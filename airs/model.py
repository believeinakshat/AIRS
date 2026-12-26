"""The detection model. Encoding, scaling and classifier are saved together as one
pipeline, so new traffic is always prepared exactly like the training data."""
from pathlib import Path

import joblib
import pandas as pd
from imblearn.over_sampling import SMOTE
from imblearn.pipeline import Pipeline
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import RandomForestClassifier
from sklearn.preprocessing import OrdinalEncoder, StandardScaler

FEATURES = [
    "proto", "sbytes", "dbytes", "spkts", "dpkts", "ackdat",
    "ct_dst_ltm", "ct_dst_sport_ltm", "ct_dst_src_ltm", "ct_flw_http_mthd",
]
MODEL_PATH = Path("models/airs_model.joblib")
SEED = 42


def features(df: pd.DataFrame) -> pd.DataFrame:
    """Pick and clean the model's input columns."""
    missing = [name for name in FEATURES if name not in df.columns]
    if missing:
        raise ValueError(f"Missing columns: {', '.join(missing)}")
    picked = df[FEATURES].copy()
    picked["proto"] = picked["proto"].astype(str).str.strip().str.lower()
    return picked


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
        raise FileNotFoundError(f"No model at {path}. Run 'python -m airs.train' first.")
    return joblib.load(path)
