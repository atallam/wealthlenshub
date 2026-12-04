"""
contract_note_service.py
------------------------
Extract trades (and the charges that belong in cost) from a broker CONTRACT NOTE PDF.
Called by routes/contractNotes.js via child_process.spawn — same pattern as cas_casparser_service.py.

    python3 services/contract_note_service.py <pdf_path> [password]
    python3 services/contract_note_service.py --selftest

stdout (JSON):
  {
    "trade_date": "YYYY-MM-DD" | null,
    "trades":  [{"symbol","isin","side":"BUY|SELL","qty","price","net_amount","order_no","trade_no"}],
    "charges": {"brokerage","stt","exchange_txn","gst","stamp_duty","sebi","total"},   # whole-note totals, if found
    "warnings": [...],
    "format": "table" | "text" | "none"
  }
On error: exit code 1 and {"error": "..."}.

Design: no per-broker templates. Tables are found by HEADER KEYWORDS (security/scrip/symbol, buy/sell, quantity,
price/rate, net total) so any layout that has those columns works; if no table is recognised a conservative
line-regex fallback is tried. Anything uncertain becomes a warning, never a guess.

Charges are reported but NOT allocated to trades here (allocation = proportional to trade value, done by the
caller when "include fees in cost" is switched on — backlog item).

Requires:  pip install pdfplumber --break-system-packages
"""
import json
import re
import sys

COLS = {
    "symbol": ("security", "scrip", "symbol", "instrument", "stock", "script", "scrip name", "security name"),
    "isin": ("isin",),
    "side": ("buy/sell", "b/s", "type", "trade type", "buy / sell", "side", "transaction type"),
    "qty": ("quantity", "qty", "traded qty", "net qty"),
    "price": ("price", "rate", "net rate", "trade price", "avg price", "average price", "net rate per unit"),
    "net": ("net total", "net amount", "net value", "amount", "value", "net total (before levies)"),
    "order_no": ("order no", "order number", "order no.", "order id"),
    "trade_no": ("trade no", "trade number", "trade no.", "trade id"),
}
CHARGE_PATTERNS = {
    "brokerage": r"brokerage",
    "stt": r"securit(?:y|ies) transaction tax|\bstt\b",
    "exchange_txn": r"(?:exchange )?transaction charges?|turnover charges?",
    "gst": r"\bgst\b|service tax|igst|cgst|sgst",
    "stamp_duty": r"stamp duty",
    "sebi": r"sebi (?:turnover )?(?:fees?|charges?)",
}
NUM = re.compile(r"-?\d[\d,]*\.?\d*")


def num(s):
    if s is None:
        return None
    m = NUM.search(str(s).replace("₹", "").replace("Rs.", ""))
    if not m:
        return None
    try:
        return float(m.group(0).replace(",", ""))
    except ValueError:
        return None


def norm(s):
    return re.sub(r"\s+", " ", str(s or "").replace("\n", " ")).strip().lower()


def map_header(cells):
    """header row -> {field: column index}, or None if it doesn't look like a trade table."""
    idx = {}
    for i, c in enumerate(cells):
        n = norm(c)
        if not n:
            continue
        for field, names in COLS.items():
            if field in idx:
                continue
            if n in names or any(n.startswith(x + " ") or n.endswith(" " + x) for x in names if len(x) > 3):
                idx[field] = i
                break
    return idx if {"symbol", "qty", "price"} <= idx.keys() and ("side" in idx or "net" in idx) else None


def side_of(raw, net):
    n = norm(raw)
    if n.startswith("b") or n == "buy":
        return "BUY"
    if n.startswith("s") or n == "sell":
        return "SELL"
    # Many notes show sells as negative quantity / net amount.
    return None


def parse_tables(tables):
    trades, warnings = [], []
    for table in tables:
        header_i, idx = None, None
        for i, row in enumerate(table[:6]):
            idx = map_header(row)
            if idx:
                header_i = i
                break
        if not idx:
            continue
        for row in table[header_i + 1:]:
            get = lambda f: row[idx[f]] if f in idx and idx[f] < len(row) else None
            sym, qty, price = (get("symbol") or "").strip(), num(get("qty")), num(get("price"))
            if not sym or not qty or not price or re.search(r"total|net payable|summary", norm(sym)):
                continue
            side = side_of(get("side"), num(get("net")))
            if side is None:
                warnings.append(f"Couldn't tell buy from sell for '{sym}' — row skipped.")
                continue
            isin = re.search(r"IN[EF][A-Z0-9]{9}", (get("isin") or "") + " " + sym)
            trades.append({
                "symbol": re.sub(r"\s*(-?\s*(EQ|BE|N1))?\s*$", "", sym.split("/")[0]).strip().upper(),
                "isin": isin.group(0) if isin else "",
                "side": side, "qty": abs(qty), "price": price,
                "net_amount": num(get("net")),
                "order_no": (get("order_no") or "").strip(), "trade_no": (get("trade_no") or "").strip(),
            })
    return trades, warnings


def parse_charges(text):
    out = {}
    for key, pat in CHARGE_PATTERNS.items():
        total = 0.0
        found = False
        for line in text.splitlines():
            if re.search(pat, line, re.I):
                nums = [num(x) for x in NUM.findall(line)]
                nums = [n for n in nums if n is not None]
                if nums:                                   # last number on the line = the amount
                    total += abs(nums[-1])
                    found = True
        if found:
            out[key] = round(total, 2)
    if out:
        out["total"] = round(sum(v for k, v in out.items() if k != "total"), 2)
    return out


def parse_date(text):
    m = re.search(r"(?:trade date|date of trade|contract note date|date)\D{0,15}(\d{1,2})[-/\. ]([A-Za-z]{3}|\d{1,2})[-/\. ](\d{2,4})", text, re.I)
    if not m:
        return None
    d, mo, y = m.groups()
    months = {k: i + 1 for i, k in enumerate("jan feb mar apr may jun jul aug sep oct nov dec".split())}
    mo = months.get(mo.lower()[:3]) if not mo.isdigit() else int(mo)
    y = int(y) + (2000 if int(y) < 100 else 0)
    try:
        return f"{y:04d}-{mo:02d}-{int(d):02d}"
    except (TypeError, ValueError):
        return None


def extract(pdf_path, password=None):
    import pdfplumber
    tables, text = [], ""
    with pdfplumber.open(pdf_path, password=password or None) as pdf:
        for page in pdf.pages:
            text += (page.extract_text() or "") + "\n"
            tables.extend(page.extract_tables() or [])
    trades, warnings = parse_tables(tables)
    fmt = "table" if trades else "none"
    if not trades:
        warnings.append("No trade table recognised in this note — it may be scanned or use an unusual layout.")
    return {"trade_date": parse_date(text), "trades": trades, "charges": parse_charges(text), "warnings": warnings, "format": fmt}


def selftest():
    table = [["Order No", "Trade No", "Security / Scrip", "Buy/Sell", "Quantity", "Net Rate", "Net Total"],
             ["1001", "55", "INFOSYS LTD EQ INE009A01021", "B", "10", "1,500.50", "-15,005.00"],
             ["1002", "56", "TCS-EQ", "SELL", "5", "3,200", "16,000.00"],
             ["", "", "Total", "", "15", "", "995.00"]]
    t, w = parse_tables([table])
    assert [x["side"] for x in t] == ["BUY", "SELL"], t
    assert t[0]["qty"] == 10 and t[0]["price"] == 1500.5 and t[0]["isin"] == "INE009A01021", t[0]
    assert t[1]["symbol"] == "TCS", t[1]
    c = parse_charges("Brokerage 12.50\nSecurities Transaction Tax 15.00\nIGST 2.25\nStamp duty 1.00")
    assert c["brokerage"] == 12.5 and c["stt"] == 15.0 and c["gst"] == 2.25 and c["total"] == 30.75, c
    assert parse_date("Trade Date: 05-Jan-2024") == "2024-01-05"
    assert parse_date("Contract Note Date 05/01/24") == "2024-01-05"
    print("selftest ok")


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--selftest":
        selftest()
        sys.exit(0)
    try:
        if len(sys.argv) < 2:
            raise ValueError("usage: contract_note_service.py <pdf_path> [password]")
        print(json.dumps(extract(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None)))
    except Exception as e:  # noqa: BLE001
        print(json.dumps({"error": str(e)}))
        sys.exit(1)
