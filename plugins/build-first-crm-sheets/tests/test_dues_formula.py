#!/usr/bin/env python3
"""Works out the new-sheet Balance formula in references/sheet-contract.md with LibreOffice.

Run: uv run --with openpyxl python plugins/build-first-crm-sheets/tests/test_dues_formula.py
"""
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile

import openpyxl
from openpyxl.formula.translate import Translator

REF = pathlib.Path(__file__).resolve().parents[1] / "skills/build-first-crm-sheets/references/sheet-contract.md"
CASES = [  # Bill amount, Received, Balance
    (1200, None, 1200), ("1200", None, 1200), ("Rs 1,200", 200, 1000), ("₹1,200", "₹200", 1000),
    ("Rs 1,200", "Rs 1,200", 0), ("twelve hundred", None, "Fix amount"), ("10/12", None, "Fix amount"),
    ("Rs 1,2", None, "Fix amount"), ("12,50", None, "Fix amount"), ("1,20,000", "20,000", 100000),
    ("1,2,000", None, "Fix amount"), ("12,000", None, 12000), ("1,20,000", None, 120000),
    ("1,00,00,000", None, 10000000), ("120,000", None, 120000), ("12,000.50", None, 12000.5),
    ("1,2 00", None, "Fix amount"), ("12 00", None, "Fix amount"), (" ₹ 5,000 /-", None, 5000),
    ("1,23,45", None, "Fix amount"), (",500", None, "Fix amount"), ("1,000.5,0", None, "Fix amount"),
    (1000, "1,2,0", "Fix amount"), (1000, "1,2 00", "Fix amount"), (1000, "12/5", "Fix amount"),
    # A date typed into a number cell is stored as a serial number (1 Feb 2000 is 36557). The formula cannot tell it from
    # an amount, so it counts it. That is why Dues F:G must be Plain text: see Stage 2 and the new-sheet steps.
    (1000, 36557, -35557),
    (None, 500, "Fix amount"), (None, None, ""),
]


def main():
    office = shutil.which("soffice") or shutil.which("libreoffice")
    if not office:
        print("SKIPPED: LibreOffice is not installed, so nothing was checked")
        return 0
    formula = re.search(r"^=IF\(AND\(TRIM\(F2.*$", REF.read_text(encoding="utf-8"), re.M)[0]
    book = openpyxl.Workbook()
    sheet = book.active
    for row, (amount, received, _) in enumerate(CASES, 2):
        sheet.cell(row, 6, amount)
        sheet.cell(row, 7, received)
        sheet.cell(row, 8, Translator(formula, origin="H2").translate_formula(f"H{row}"))
    with tempfile.TemporaryDirectory() as tmp:
        tmp = pathlib.Path(tmp)
        book.save(tmp / "dues.xlsx")
        try:
            subprocess.run([office, f"-env:UserInstallation=file://{tmp}/profile", "--headless", "--convert-to",
                            "xlsx", "--outdir", str(tmp / "out"), str(tmp / "dues.xlsx")], check=True,
                           capture_output=True, timeout=180)
        except OSError as problem:
            print(f"SKIPPED: LibreOffice could not start here ({problem}), so nothing was checked")
            return 0
        except subprocess.CalledProcessError as problem:
            print(f"FAIL: LibreOffice stopped with code {problem.returncode}\n{problem.stderr.decode(errors='replace')}")
            return 1
        except subprocess.TimeoutExpired:
            print("FAIL: LibreOffice did not finish in 180 seconds")
            return 1
        done = openpyxl.load_workbook(tmp / "out/dues.xlsx", data_only=True).active
        got = [done.cell(row, 8).value for row in range(2, len(CASES) + 2)]
    got = ["" if value is None else value for value in got]
    want = [case[2] for case in CASES]
    print("PASS" if got == want else f"FAIL: got {got}, want {want}")
    return 0 if got == want else 1


if __name__ == "__main__":
    sys.exit(main())
