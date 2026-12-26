"""Check connections for attacks and respond to them.

Blocking is SIMULATED: addresses are written to a log and nothing on the network changes.
"""
import argparse
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd

from airs.model import MODEL_PATH, features, load

ALERTS_PATH = Path("reports/alerts.csv")
ATTACK = 1


def detect(model, df: pd.DataFrame, threshold: float = 0.5) -> pd.DataFrame:
    """Return the connections that look like attacks, with the model's confidence."""
    if df.empty:
        return df.assign(confidence=pd.Series(dtype=float))
    column = list(model.classes_).index(ATTACK)
    confidence = model.predict_proba(features(df))[:, column]
    return df.assign(confidence=confidence)[confidence >= threshold]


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
    parser.add_argument("--model", type=Path, default=MODEL_PATH)
    args = parser.parse_args()

    traffic = pd.read_csv(args.input)
    traffic = with_addresses(traffic.sample(min(args.limit, len(traffic)), random_state=0))
    alerts = detect(load(args.model), traffic, args.threshold)
    blocked = respond(alerts)
    print(f"Checked {len(traffic)} connections: {len(alerts)} flagged as attacks")
    if "label" in traffic:
        attacks = int((traffic["label"] == ATTACK).sum())
        print(f"Real attacks: {attacks}, caught: {int((alerts['label'] == ATTACK).sum())}")
    print(f"Simulated blocks: {len(blocked)} addresses. Nothing on the network was changed.")
    print(f"Alerts saved to {ALERTS_PATH}")


if __name__ == "__main__":
    main()
