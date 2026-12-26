"""Update the model with new labelled traffic, keeping it only if it is at least as good."""
import argparse
from pathlib import Path

import pandas as pd
from sklearn.metrics import f1_score
from sklearn.model_selection import train_test_split

from airs.model import MODEL_PATH, SEED, build, features, load, save
from airs.train import TRAIN_FILE

FOREST_SETTINGS = ("n_estimators", "max_depth", "min_samples_split", "min_samples_leaf", "max_features")


def retrain(current, base: pd.DataFrame, new: pd.DataFrame):
    """Return (model, old F1, new F1, whether the new model was kept).

    30% of the new rows are held back to compare both models fairly.
    """
    if "label" not in new:
        raise ValueError("New data needs a 'label' column: 0 for normal, 1 for attack.")
    if not set(new["label"].unique()) <= {0, 1} or new["label"].value_counts().reindex([0, 1], fill_value=0).min() < 10:
        raise ValueError("New data needs at least 10 normal and 10 attack rows, labelled 0 and 1.")
    learn, check = train_test_split(new, test_size=0.3, stratify=new["label"], random_state=SEED)
    # Rows also present in the training data would make the comparison too easy.
    known = pd.util.hash_pandas_object(features(pd.concat([base, learn])), index=False)
    unseen = ~pd.util.hash_pandas_object(features(check), index=False).isin(set(known))
    check = check[unseen.to_numpy()]
    if check["label"].nunique() < 2:
        raise ValueError("Too few new connections: most of these rows are already in the training data.")

    combined = pd.concat([base, learn], ignore_index=True)
    forest = current.named_steps["forest"].get_params()
    candidate = build(**{name: forest[name] for name in FOREST_SETTINGS})
    candidate.fit(features(combined), combined["label"])

    before = f1_score(check["label"], current.predict(features(check)))
    after = f1_score(check["label"], candidate.predict(features(check)))
    kept = after >= before
    return (candidate if kept else current), before, after, kept


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("new", type=Path, help="CSV file of new labelled connections")
    parser.add_argument("--data", type=Path, default=Path("data"), help="folder with the original training file")
    parser.add_argument("--model", type=Path, default=MODEL_PATH)
    args = parser.parse_args()

    model, before, after, kept = retrain(
        load(args.model), pd.read_csv(args.data / TRAIN_FILE), pd.read_csv(args.new)
    )
    print(f"F1 on held-back new data: {before:.4f} before, {after:.4f} after")
    if kept:
        save(model, args.model)
        print("New model saved.")
    else:
        print("The new model was worse, so the current one was kept.")


if __name__ == "__main__":
    main()
