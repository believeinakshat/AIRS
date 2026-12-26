"""The detection models. Everything a model needs is saved together as one pipeline,
so new traffic is always prepared exactly like the training data.

Version 1 is a Random Forest on ten columns. Version 2 is gradient boosting on 15.
"""
from pathlib import Path

import joblib
import pandas as pd
from imblearn.over_sampling import SMOTE
from imblearn.pipeline import Pipeline
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingClassifier, RandomForestClassifier
from sklearn.preprocessing import OrdinalEncoder, StandardScaler

FEATURES = [
    "proto", "sbytes", "dbytes", "spkts", "dpkts", "ackdat",
    "ct_dst_ltm", "ct_dst_sport_ltm", "ct_dst_src_ltm", "ct_flw_http_mthd",
]
# Version 2 uses the 15 columns that mattered most on held-back training rows. The choice left out:
# - sttl, dttl and ct_state_ttl, which may only reflect how the lab network was set up
# - stcpb and dtcpb, which are random starting numbers
# - id, which is a row number
FEATURES_V2 = [
    "proto", "service", "state", "sbytes", "dbytes", "dpkts", "dload", "smean", "dmean", "ackdat",
    "ct_srv_src", "ct_srv_dst", "ct_dst_ltm", "ct_src_ltm", "ct_dst_src_ltm",
]
COLUMNS = {1: FEATURES, 2: FEATURES_V2}
TEXT = ["proto", "service", "state"]
MODEL_PATH = Path("models/airs_model.joblib")
SEED = 42


def versioned(path: Path, version: int) -> Path:
    """Version 1 keeps the plain file name; later versions get a suffix, such as _v2."""
    path = Path(path)
    return path if version == 1 else path.with_stem(f"{path.stem}_v{version}")


def features(df: pd.DataFrame, columns: list[str] = FEATURES) -> pd.DataFrame:
    """Pick and clean the input columns."""
    missing = [name for name in columns if name not in df.columns]
    if missing:
        raise ValueError(f"Missing columns: {', '.join(missing)}")
    picked = df[list(columns)].copy()
    for name in TEXT:
        if name in picked:
            picked[name] = picked[name].astype(str).str.strip().str.lower()
    return picked


def inputs(model, df: pd.DataFrame) -> pd.DataFrame:
    """The columns this model was trained on, whichever version it is."""
    return features(df, list(model.feature_names_in_))


def build(n_jobs: int = -1, **forest) -> Pipeline:
    """SMOTE runs only while fitting; it never touches traffic being checked."""
    encode = ColumnTransformer(
        # Protocols that were not in the training data all get the code -1.
        [("proto", OrdinalEncoder(handle_unknown="use_encoded_value", unknown_value=-1), ["proto"])],
        remainder="passthrough",
    )
    return Pipeline([
        ("encode", encode),
        ("scale", StandardScaler()),
        ("smote", SMOTE(random_state=SEED)),
        ("forest", RandomForestClassifier(random_state=SEED, n_jobs=n_jobs, **forest)),
    ])


def build_v2(**boosting) -> Pipeline:
    """Each tree corrects the mistakes of the ones before it. Instead of SMOTE,
    the rarer class simply counts for more. No scaling is needed."""
    encode = ColumnTransformer(
        # New values get the code -1, which the classifier treats as missing. It accepts at most
        # 255 values per column, so very rare ones share a code.
        [("text", OrdinalEncoder(handle_unknown="use_encoded_value", unknown_value=-1, max_categories=250), TEXT)],
        remainder="passthrough",
    )
    return Pipeline([
        ("encode", encode),
        ("boost", HistGradientBoostingClassifier(
            categorical_features=list(range(len(TEXT))), early_stopping=False,
            class_weight="balanced", random_state=SEED, **boosting,
        )),
    ])


def save(model: Pipeline, path: Path = MODEL_PATH) -> None:
    """Write to a temporary file first, so a failed save cannot damage the old model."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    joblib.dump(model, temporary, compress=3)
    temporary.replace(path)


def load(path: Path = MODEL_PATH) -> Pipeline:
    """Only load model files you created: joblib files can run code when opened."""
    if not Path(path).exists():
        raise FileNotFoundError(f"No model at {path}. Run 'python -m airs.train' first (add --version 2 for version 2).")
    return joblib.load(path)
