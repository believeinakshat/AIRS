"""Update the model with new labelled traffic, keeping it only if it is at least as good."""
import argparse
from pathlib import Path

import pandas as pd
from sklearn.base import clone
from sklearn.metrics import f1_score
from sklearn.model_selection import train_test_split

from airs.model import MODEL_PATH, SEED, inputs, load, save, versioned
from airs.train import FILES, without_repeats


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
    known = pd.util.hash_pandas_object(inputs(current, pd.concat([base, learn])), index=False)
    unseen = ~pd.util.hash_pandas_object(inputs(current, check), index=False).isin(set(known))
    check = check[unseen.to_numpy()]
    if check["label"].nunique() < 2:
        raise ValueError("Too few new connections: most of these rows are already in the training data.")

    combined = pd.concat([base, learn], ignore_index=True)
    candidate = clone(current)  # same version and settings, not yet trained
    X, y = inputs(current, combined), combined["label"]
    if "boost" in current.named_steps:  # version 2 learns from each connection once
        X, y = without_repeats(X, y)
    candidate.fit(X, y)

    before = f1_score(check["label"], current.predict(inputs(current, check)))
    after = f1_score(check["label"], candidate.predict(inputs(current, check)))
    kept = after >= before
    return (candidate if kept else current), before, after, kept


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("new", type=Path, help="CSV file of new labelled connections")
    parser.add_argument("--data", type=Path, default=Path("data"), help="folder with the original training file")
    parser.add_argument("--version", type=int, choices=[1, 2], default=1, help="which model to update")
    args = parser.parse_args()
    path = versioned(MODEL_PATH, args.version)

    model, before, after, kept = retrain(
        load(path), pd.read_csv(args.data / FILES[args.version][0]), pd.read_csv(args.new)
    )
    print(f"F1 on held-back new data: {before:.4f} before, {after:.4f} after")
    if kept:
        save(model, path)
        print("New model saved.")
    else:
        print("The new model was worse, so the current one was kept.")


if __name__ == "__main__":
    main()
