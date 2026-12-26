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
from sklearn.inspection import permutation_importance
from sklearn.metrics import (
    accuracy_score, confusion_matrix, f1_score, precision_score, recall_score, roc_auc_score,
)
from sklearn.model_selection import StratifiedGroupKFold

from airs.model import (
    COLUMNS, MODEL_PATH, SEED, TEXT, build, build_v2, features, inputs, save, versioned,
)

# Which file each version learns from, and which it is tested on. Some copies of the dataset have
# the two names swapped. Version 2 learns from the larger one, whatever it is called.
SMALL, LARGE = "UNSW_NB15_training-set.csv", "UNSW_NB15_testing-set.csv"  # 82,332 and 175,341 rows
FILES = {1: (SMALL, LARGE), 2: (LARGE, SMALL)}
METRICS_PATH = Path("reports/metrics.json")


def forest_settings(trial: optuna.Trial) -> dict:
    return {
        "n_estimators": trial.suggest_int("n_estimators", 50, 300),
        "max_depth": trial.suggest_int("max_depth", 5, 50),
        "min_samples_split": trial.suggest_int("min_samples_split", 2, 10),
        "min_samples_leaf": trial.suggest_int("min_samples_leaf", 1, 5),
        "max_features": trial.suggest_categorical("max_features", ["sqrt", "log2"]),
    }


def boosting_settings(trial: optuna.Trial) -> dict:
    return {
        "max_iter": trial.suggest_int("max_iter", 80, 250),
        "learning_rate": trial.suggest_float("learning_rate", 0.03, 0.2, log=True),
        "max_leaf_nodes": trial.suggest_int("max_leaf_nodes", 15, 63),
        "min_samples_leaf": trial.suggest_int("min_samples_leaf", 10, 100),
        "l2_regularization": trial.suggest_float("l2_regularization", 0.01, 10, log=True),
    }


RECIPES = {1: (build, forest_settings), 2: (build_v2, boosting_settings)}


def without_repeats(X: pd.DataFrame, y: pd.Series) -> tuple[pd.DataFrame, pd.Series]:
    """Keep one copy of each connection, so common ones do not count many times over."""
    first = ~X.assign(label=y).duplicated()
    return X[first], y[first]


def tune(X: pd.DataFrame, y: pd.Series, trials: int, folds: int = 3, version: int = 1) -> dict:
    make, settings = RECIPES[version]
    # UNSW-NB15 repeats many connections. Identical rows stay in the same fold, so the
    # model is never checked on a row it has already seen.
    groups = pd.util.hash_pandas_object(X, index=False)
    splits = list(StratifiedGroupKFold(folds, shuffle=True, random_state=SEED).split(X, y, groups))

    def objective(trial: optuna.Trial) -> float:
        params = settings(trial)
        scores = []
        for fit, check in splits:
            model = make(**params).fit(X.iloc[fit], y.iloc[fit])
            scores.append(roc_auc_score(y.iloc[check], model.predict_proba(X.iloc[check])[:, 1]))
        return float(np.mean(scores))

    study = optuna.create_study(direction="maximize", sampler=optuna.samplers.TPESampler(seed=SEED))
    study.optimize(objective, n_trials=trials)
    return study.best_params


def score(model, test: pd.DataFrame) -> dict:
    X, y = inputs(model, test), test["label"]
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


def trade_off(model, test: pd.DataFrame) -> list[dict]:
    """Results at each sensitivity, for the dashboard's slider. Not used to choose settings."""
    chance = model.predict_proba(inputs(model, test))[:, 1]
    attack = (test["label"] == 1).to_numpy()
    types = test["attack_cat"].str.strip() if "attack_cat" in test else None
    rows = []
    for percent in range(5, 100, 5):
        flagged = chance >= percent / 100
        row = {
            "percent": percent,
            "caught": int((flagged & attack).sum()),
            "false_alarms": int((flagged & ~attack).sum()),
        }
        if types is not None:
            row["types"] = {k: int(v) for k, v in types[flagged & attack].value_counts().sort_index().items()}
        rows.append(row)
    return rows


def typical_values(df: pd.DataFrame, columns: list[str] = COLUMNS[1]) -> dict:
    """Middle value of each numeric feature for normal and attack connections."""
    middle = df.groupby("label")[[name for name in columns if name not in TEXT]].median()
    return {name: {"normal": float(middle.loc[0, name]), "attack": float(middle.loc[1, name])} for name in middle}


def importances(model, train: pd.DataFrame) -> dict:
    """Share of the model's decisions that rests on each column."""
    if "forest" not in model.named_steps:
        # Boosting has no built-in shares, so measure how much worse the model gets when one
        # column is shuffled. Training rows are used, so the test file stays untouched.
        rows = train.sample(min(10_000, len(train)), random_state=SEED)
        X = inputs(model, rows)
        drop = permutation_importance(
            model, X, rows["label"], scoring="neg_log_loss", n_repeats=2, random_state=SEED,
        ).importances_mean.clip(0)
        return dict(zip(X.columns, (drop / (drop.sum() or 1)).tolist()))
    names = [name.split("__")[-1] for name in model.named_steps["encode"].get_feature_names_out()]
    return dict(zip(names, model.named_steps["forest"].feature_importances_.tolist()))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=Path("data"), help="folder with the two UNSW-NB15 files")
    parser.add_argument("--trials", type=int, default=15, help="how many settings to try")
    parser.add_argument("--version", type=int, choices=[1, 2], default=1, help="which model to train")
    args = parser.parse_args()
    columns = COLUMNS[args.version]
    model_path, metrics_path = versioned(MODEL_PATH, args.version), versioned(METRICS_PATH, args.version)

    train_file, test_file = FILES[args.version]
    train = pd.read_csv(args.data / train_file)
    test = pd.read_csv(args.data / test_file)
    X, y = features(train, columns), train["label"]
    if args.version == 2:
        X, y = without_repeats(X, y)

    params = tune(X, y, args.trials, version=args.version)
    model = RECIPES[args.version][0](**params).fit(X, y)
    save(model, model_path)

    report = {
        "version": args.version,
        "dataset": {"name": "UNSW-NB15", "train_rows": len(X), "test_rows": len(test)},
        "settings": params,
        "trials": args.trials,
        **score(model, test),
        "importances": importances(model, train),
        "typical": typical_values(train, columns),
        "trade_off": trade_off(model, test),
    }
    metrics_path.parent.mkdir(exist_ok=True)
    metrics_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    for name in ("accuracy", "precision", "recall", "f1", "roc_auc", "false_alarm_rate"):
        print(f"{name}: {report[name]:.4f}")
    print(f"Model saved to {model_path}, results to {metrics_path}")


if __name__ == "__main__":
    main()
