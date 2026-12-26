"""Check connections for attacks and respond to them.

Blocking is SIMULATED: addresses are written to a log and nothing on the network changes.
"""
import argparse
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd

from airs.model import COLUMNS, MODEL_PATH, inputs, load, versioned

ALERTS_PATH = Path("reports/alerts.csv")
CHECKED_PATH = Path("reports/checked.csv")
ATTACK = 1


def assess(model, df: pd.DataFrame) -> pd.DataFrame:
    """Add the model's confidence that each connection is an attack."""
    if df.empty:
        return df.assign(confidence=pd.Series(dtype=float))
    column = list(model.classes_).index(ATTACK)
    return df.assign(confidence=model.predict_proba(inputs(model, df))[:, column])


def detect(model, df: pd.DataFrame, threshold: float = 0.5) -> pd.DataFrame:
    """Return the connections that look like attacks, with the model's confidence."""
    checked = assess(model, df)
    return checked[checked["confidence"] >= threshold]


def save_checked(checked: pd.DataFrame, path: Path = CHECKED_PATH, columns: list[str] = COLUMNS[1]) -> None:
    """Keep every checked connection, so the dashboard can replay them."""
    keep = ["srcip", "simulated_address", *columns, "confidence", "label", "attack_cat"]
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    checked[[name for name in keep if name in checked]].to_csv(path, index=False)


def with_addresses(df: pd.DataFrame) -> pd.DataFrame:
    """The UNSW-NB15 train and test files have no addresses, so stand-ins are added.
    They come from 203.0.113.0/24, a range reserved for examples."""
    if "srcip" in df.columns:
        return df.assign(simulated_address=False)
    stand_ins = [f"203.0.113.{row % 254 + 1}" for row in range(len(df))]
    return df.assign(srcip=stand_ins, simulated_address=True)


def respond(alerts: pd.DataFrame, path: Path = ALERTS_PATH) -> list[str]:
    """Log every alert and return the addresses that would be blocked."""
    log = alerts[["srcip", "simulated_address", "proto", "confidence"]].copy()
    log.insert(0, "time", datetime.now(timezone.utc).isoformat(timespec="seconds"))
    log["action"] = "simulated block"
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    log.to_csv(path, index=False)
    return sorted(alerts["srcip"].unique())


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="CSV file of connections to check")
    parser.add_argument("--limit", type=int, default=1000, help="how many random rows to check")
    parser.add_argument("--threshold", type=float, default=0.5, help="confidence needed to raise an alert")
    parser.add_argument("--version", type=int, choices=[1, 2], default=1, help="which model to use")
    args = parser.parse_args()

    traffic = pd.read_csv(args.input)
    traffic = with_addresses(traffic.sample(min(args.limit, len(traffic)), random_state=0))
    checked = assess(load(versioned(MODEL_PATH, args.version)), traffic)
    save_checked(checked, versioned(CHECKED_PATH, args.version), COLUMNS[args.version])
    alerts = checked[checked["confidence"] >= args.threshold]
    blocked = respond(alerts)
    print(f"Checked {len(traffic)} connections: {len(alerts)} flagged as attacks")
    if "label" in traffic:
        attacks = int((traffic["label"] == ATTACK).sum())
        print(f"Real attacks: {attacks}, caught: {int((alerts['label'] == ATTACK).sum())}")
    print(f"Simulated blocks: {len(blocked)} addresses. Nothing on the network was changed.")
    print(f"Alerts saved to {ALERTS_PATH}")


if __name__ == "__main__":
    main()
