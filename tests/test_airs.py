"""Fast tests on made-up traffic, so the dataset is not needed."""
import json

import numpy as np
import pandas as pd
import pytest

from airs import dashboard, model as models
from airs.detect import detect, respond, with_addresses
from airs.retrain import retrain
from airs.train import importances, score, tune


def traffic(rows: int, seed: int) -> pd.DataFrame:
    """Attacks send far more bytes than normal connections."""
    rng = np.random.default_rng(seed)
    label = rng.integers(0, 2, rows)
    df = pd.DataFrame({name: rng.integers(0, 50, rows) for name in models.FEATURES if name != "proto"})
    df["sbytes"] = np.where(label == 1, rng.integers(5000, 9000, rows), rng.integers(100, 2000, rows))
    df["proto"] = rng.choice(["tcp", "udp"], rows)
    df["attack_cat"] = np.where(label == 1, "DoS", "Normal")
    return df.assign(label=label)


@pytest.fixture(scope="module")
def base():
    return traffic(400, 1)


@pytest.fixture(scope="module")
def trained(base):
    return models.build(n_estimators=20, n_jobs=1).fit(models.features(base), base["label"])


def test_attacks_are_reported(trained):
    df = traffic(200, 2)
    alerts = detect(trained, df)
    assert len(alerts) > 0
    assert set(alerts.index) == set(df.index[df["label"] == 1])


def test_one_connection_gets_the_same_answer_as_in_a_batch(trained):
    df = traffic(50, 3)
    whole = trained.predict(models.features(df))
    single = [trained.predict(models.features(df.iloc[[row]]))[0] for row in range(len(df))]
    assert list(whole) == single


def test_protocol_spelling_and_unknown_protocols(trained):
    df = traffic(40, 4)
    assert len(detect(trained, df.assign(proto=df["proto"].str.upper() + " "))) == len(detect(trained, df))
    detect(trained, df.assign(proto="never-seen"))


def test_missing_columns_and_empty_input(trained):
    with pytest.raises(ValueError, match="sbytes"):
        detect(trained, traffic(5, 5).drop(columns="sbytes"))
    assert detect(trained, traffic(5, 5).iloc[:0]).empty


def test_saved_model_gives_the_same_answers(trained, tmp_path):
    path = tmp_path / "model.joblib"
    models.save(trained, path)
    X = models.features(traffic(50, 6))
    assert (models.load(path).predict(X) == trained.predict(X)).all()
    with pytest.raises(FileNotFoundError, match="airs.train"):
        models.load(tmp_path / "none.joblib")


def test_blocking_is_logged_as_simulated(trained, tmp_path):
    log = tmp_path / "alerts.csv"
    blocked = respond(detect(trained, with_addresses(traffic(50, 7))), log)
    saved = pd.read_csv(log)
    assert blocked and set(saved["action"]) == {"simulated block"}
    assert saved["simulated_address"].all() and saved["srcip"].str.startswith("203.0.113.").all()


def test_tuning_and_scoring(base, trained):
    assert set(tune(models.features(base), base["label"], trials=1, folds=2)) >= {"n_estimators", "max_depth"}
    result = score(trained, traffic(200, 8))
    assert result["accuracy"] == 1 and result["attack_types"]["DoS"]["detected"] == 1
    assert max(importances(trained), key=importances(trained).get) == "sbytes"


def test_retraining_keeps_the_better_model(base, trained):
    updated, before, after, kept = retrain(trained, base, traffic(200, 9))
    assert kept and after >= before and updated is not trained
    # Wrongly labelled data must not replace a model that is right.
    wrong = base.assign(label=1 - base["label"])
    new = traffic(100, 10)
    same, before, after, kept = retrain(trained, wrong, new)
    assert not kept and same is trained and after < before


def test_retraining_rejects_bad_data(base, trained):
    with pytest.raises(ValueError, match="label"):
        retrain(trained, base, base.drop(columns="label"))
    with pytest.raises(ValueError, match="at least 10"):
        retrain(trained, base, base.assign(label=1))
    with pytest.raises(ValueError, match="already"):
        retrain(trained, base, base)


def test_dashboard(trained, tmp_path):
    metrics, alerts = tmp_path / "metrics.json", tmp_path / "alerts.csv"
    assert "airs.train" in str(dashboard.layout(metrics, alerts))
    report = {"dataset": {"name": "Test", "test_rows": 200}, **score(trained, traffic(200, 11)), "importances": importances(trained)}
    metrics.write_text(json.dumps(report))
    assert "No detection run yet" in str(dashboard.layout(metrics, alerts))
    respond(detect(trained, with_addresses(traffic(50, 12))), alerts)
    assert "Blocking is simulated" in str(dashboard.layout(metrics, alerts))
    respond(detect(trained, with_addresses(traffic(50, 12)), threshold=2), alerts)
    assert "0 connections flagged" in str(dashboard.layout(metrics, alerts))
