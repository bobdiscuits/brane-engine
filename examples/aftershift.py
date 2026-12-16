"""Build a fictional dated Trace exercise without external inputs."""
import argparse
from pathlib import Path
import sys

def records():
    return {
        "Alerts/T-103.md": """---
type: ticket
key: T-103
status: investigating
---
# The overnight render stopped

Day 28 · A workstation stopped responding during a long render. Was the same component family present in an earlier incident?

Workload · [[Evidence/Long render]]
Replacement, received **after** the incident · [[Inventory/Unit K8]]

@incident day=28 known=28 [[Inventory/Unit K6]]

Open **Trace** to **T-201** and try without the workload. Switch to **Dated evidence**. Compare what was known on day 28 with the correction received on day 31.

#investigation #render
""",
        "Evidence/Long render.md": "# Long render\n\nThe reports describe the same workload. A matching task does not identify a cause.\n",
        "Families/Orbit.md": "# Orbit family\n\nTwo models share a design family. No diagnostic evidence establishes a common fault.\n",
        "Families/Terra.md": "# Terra family\n\nThe receiving log used this value before an inventory correction.\n",
        "Inventory/Unit K6.md": """# Unit K6

Initial inventory ledger.

@fact from=23 through=28 known=23 [[Families/Terra]]

A late serial-number check corrected the family on the original ledger. Keep both readings.

@fact from=23 through=28 known=31 corrects=23 [[Families/Orbit]]
""",
        "Inventory/Unit K8.md": """# Unit K8

@fact from=29 through=35 known=29 [[Families/Orbit]]

This replacement arrived the day after the outage. Its configuration belongs to a different workstation.
""",
        "Inventory/Unit R.md": """# Unit R

@fact from=12 through=12 known=12 [[Families/Orbit]]

The service record identifies the family for the day of the earlier failure.
""",
        "Tickets/T-201.md": """---
type: ticket
key: T-201
status: resolved
---
# Earlier render failure

Day 12 · A restart, a cable change and better ventilation were tried together. The next render completed.

Workload · [[Evidence/Long render]]

@incident day=12 known=12 [[Inventory/Unit R]]

#investigation #render
""",
    }


def generate():
    sys.path.insert(0, str(Path(__file__).resolve().parent/'history'))
    from build import zip_notes
    return zip_notes({name:body.encode() for name,body in records().items()})


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("path", type=Path)
    cli.add_argument("--check", action="store_true")
    args = cli.parse_args()
    data = generate()
    if args.check:
        if data != args.path.read_bytes():
            cli.error("Dated exercise differs from the generated sample")
    else:
        with args.path.open("xb") as out:
            out.write(data)
