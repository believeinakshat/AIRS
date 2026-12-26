"""Tune, train and score the model.

Settings are chosen by cross-validation inside the training file. The test file is
used once, at the end, so its score is a fair estimate.
"""
import argparse
import json
from pathlib import Path

import numpy as np
import optuna
import pandas as pd
from sklearn.metrics import (
    accuracy_score, confusion_matrix, f1_score, precision_score, recall_score, roc_auc_score,
)
from sklearn.model_selection import StratifiedGroupKFold

from airs.model import MODEL_PATH, SEED, build, features, save

TRAIN_FILE = "UNSW_NB15_training-set.csv"
TEST_FILE = "UNSW_NB15_testing-set.csv"
METRICS_PATH = Path("reports/metrics.json")


def tune(X: pd.DataFrame, y: pd.Series, trials: int, folds: int = 3) -> dict:
    # UNSW-NB15 repeats many connections. Identical rows stay in the same fold, so the
    # model is never checked on a row it has already seen.
    groups = pd.util.hash_pandas_object(X, index=False)
    splits = list(StratifiedGroupKFold(folds, shuffle=True, random_state=SEED).split(X, y, groups))

    def objective(trial: optuna.Trial) -> float:
        params = {
            "n_estimators": trial.suggest_int("n_estimators", 50, 300),
            "max_depth": trial.suggest_int("max_depth", 5, 50),
            "min_samples_split": trial.suggest_int("min_samples_split", 2, 10),
            "min_samples_leaf": trial.suggest_int("min_samples_leaf", 1, 5),
            "max_features": trial.suggest_categorical("max_features", ["sqrt", "log2"]),
        }
        scores = []
        for fit, check in splits:
            model = build(**params).fit(X.iloc[fit], y.iloc[fit])
            scores.append(roc_auc_score(y.iloc[check], model.predict_proba(X.iloc[check])[:, 1]))
        return float(np.mean(scores))

    study = optuna.create_study(direction="maximize", sampler=optuna.samplers.TPESampler(seed=SEED))
    study.optimize(objective, n_trials=trials)
    return study.best_params


def score(model, test: pd.DataFrame) -> dict:
    X, y = features(test), test["label"]
    guess = model.predict(X)
    chance = model.predict_proba(X)[:, 1]
    normal_ok, false_alarms, missed, caught = confusion_matrix(y, guess, labels=[0, 1]).ravel().tolist()
    result = {
        "accuracy": accuracy_score(y, guess),
        "precision": precision_score(y, guess),
        "recall": recall_score(y, guess),
        "f1": f1_score(y, guess),
        "roc_auc": roc_auc_score(y, chance),
        "false_alarm_rate": false_alarms / (false_alarms + normal_ok),
        "confusion": {"normal_ok": normal_ok, "false_alarms": false_alarms, "missed": missed, "caught": caught},
    }
    if "attack_cat" in test:
        attacks = test.assign(caught=guess)[y == 1]
        by_type = attacks.groupby(attacks["attack_cat"].str.strip())["caught"].agg(["mean", "size"])
        result["attack_types"] = {
            name: {"detected": float(row["mean"]), "connections": int(row["size"])}
            for name, row in by_type.iterrows()
        }
    return result


def importances(model) -> dict:
    names = [name.split("__")[-1] for name in model.named_steps["encode"].get_feature_names_out()]
    return dict(zip(names, model.named_steps["forest"].feature_importances_.tolist()))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=Path("data"), help="folder with the two UNSW-NB15 files")
    parser.add_argument("--trials", type=int, default=15, help="how many settings to try")
    args = parser.parse_args()

    train = pd.read_csv(args.data / TRAIN_FILE)
    test = pd.read_csv(args.data / TEST_FILE)
    X, y = features(train), train["label"]

    params = tune(X, y, args.trials)
    model = build(**params).fit(X, y)
    save(model)

    report = {
        "dataset": {"name": "UNSW-NB15", "train_rows": len(train), "test_rows": len(test)},
        "settings": params,
        "trials": args.trials,
        **score(model, test),
        "importances": importances(model),
    }
    METRICS_PATH.parent.mkdir(exist_ok=True)
    METRICS_PATH.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    for name in ("accuracy", "precision", "recall", "f1", "roc_auc", "false_alarm_rate"):
        print(f"{name}: {report[name]:.4f}")
    print(f"Model saved to {MODEL_PATH}, results to {METRICS_PATH}")


if __name__ == "__main__":
    main()
