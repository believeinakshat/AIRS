"""Fast tests on made-up traffic, so the dataset is not needed."""
import json
from http.server import ThreadingHTTPServer
from threading import Thread
from urllib.error import HTTPError
from urllib.request import urlopen

import numpy as np
import pandas as pd
import pytest

from airs import dashboard, model as models
from airs.detect import assess, detect, respond, save_checked, with_addresses
from airs.export import export
from airs.retrain import retrain
from airs.train import importances, score, trade_off, tune, typical_values, without_repeats


def traffic(rows: int, seed: int) -> pd.DataFrame:
    """Attacks send far more bytes than normal connections."""
    rng = np.random.default_rng(seed)
    label = rng.integers(0, 2, rows)
    columns = dict.fromkeys(models.FEATURES + models.FEATURES_V2)  # without duplicates, in a fixed order
    df = pd.DataFrame({name: rng.integers(0, 50, rows) for name in columns if name not in models.TEXT})
    df["sbytes"] = np.where(label == 1, rng.integers(5000, 9000, rows), rng.integers(100, 2000, rows))
    df["proto"] = rng.choice(["tcp", "udp"], rows)
    df["service"], df["state"] = rng.choice(["-", "http"], rows), rng.choice(["FIN", "CON"], rows)
    df["attack_cat"] = np.where(label == 1, "DoS", "Normal")
    return df.assign(label=label)


@pytest.fixture(scope="module")
def base():
    return traffic(400, 1)


@pytest.fixture(scope="module", params=[1, 2])
def trained(base, request):
    """Every test that uses a trained model runs once for each version."""
    make = models.build(n_estimators=20, n_jobs=1) if request.param == 1 else models.build_v2(max_iter=20)
    return make.fit(models.features(base, models.COLUMNS[request.param]), base["label"])


def test_attacks_are_reported(trained):
    df = traffic(200, 2)
    alerts = detect(trained, df)
    assert len(alerts) > 0
    assert set(alerts.index) == set(df.index[df["label"] == 1])


def test_one_connection_gets_the_same_answer_as_in_a_batch(trained):
    df = traffic(50, 3)
    whole = trained.predict(models.inputs(trained, df))
    single = [trained.predict(models.inputs(trained, df.iloc[[row]]))[0] for row in range(len(df))]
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
    X = models.inputs(trained, traffic(50, 6))
    assert (models.load(path).predict(X) == trained.predict(X)).all()
    with pytest.raises(FileNotFoundError, match="airs.train"):
        models.load(tmp_path / "none.joblib")


def test_blocking_is_logged_as_simulated(trained, tmp_path):
    log = tmp_path / "alerts.csv"
    blocked = respond(detect(trained, with_addresses(traffic(50, 7))), log)
    saved = pd.read_csv(log)
    assert blocked and set(saved["action"]) == {"simulated block"}
    assert saved["simulated_address"].all() and saved["srcip"].str.startswith("203.0.113.").all()


def test_scoring(base, trained):
    result = score(trained, traffic(200, 8))
    assert result["accuracy"] == 1 and result["attack_types"]["DoS"]["detected"] == 1
    shares = importances(trained, base)
    assert max(shares, key=shares.get) == "sbytes"


def test_tuning(base):
    found = tune(models.features(base), base["label"], trials=1, folds=2)
    assert set(models.build(**found).named_steps["forest"].get_params()) >= set(found)
    found = tune(models.features(base, models.FEATURES_V2), base["label"], trials=1, folds=2, version=2)
    assert set(models.build_v2(**found).named_steps["boost"].get_params()) >= set(found)


def test_version_two_ignores_the_lab_columns():
    assert not {"id", "sttl", "dttl", "ct_state_ttl", "stcpb", "dtcpb", "label", "attack_cat"} & set(models.FEATURES_V2)
    assert len(set(models.FEATURES_V2)) == len(models.FEATURES_V2) == 15
    assert models.versioned("reports/metrics.json", 2).name == "metrics_v2.json"
    assert models.versioned("reports/metrics.json", 1).name == "metrics.json"


def test_repeats_are_removed(base):
    X, y = models.features(base, models.FEATURES_V2), base["label"]
    doubled, labels = pd.concat([X, X], ignore_index=True), pd.concat([y, y], ignore_index=True)
    fewer, kept = without_repeats(doubled, labels)
    assert len(fewer) == len(kept) == len(X)
    # The same connection with the other answer is not a repeat.
    assert len(without_repeats(doubled, pd.concat([y, 1 - y], ignore_index=True))[0]) == 2 * len(X)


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


def test_sensitivity_trade_off(trained):
    test = traffic(200, 11)
    rows = trade_off(trained, test)
    middle = next(row for row in rows if row["percent"] == 50)
    counts = score(trained, test)["confusion"]
    assert (middle["caught"], middle["false_alarms"]) == (counts["caught"], counts["false_alarms"])
    assert [row["caught"] for row in rows] == sorted((row["caught"] for row in rows), reverse=True)


def test_dashboard_data(trained, base, tmp_path):
    metrics, checked = tmp_path / "metrics.json", tmp_path / "checked.csv"
    assert json.loads(dashboard.data(metrics, checked)) == dict.fromkeys("12", {"report": None, "run": None})
    metrics.write_text(json.dumps({"typical": typical_values(base)}))
    save_checked(assess(trained, with_addresses(traffic(50, 12))), checked)
    both = json.loads(dashboard.data(metrics, checked))
    assert both["2"] == {"report": None, "run": None}
    data = both["1"]
    assert len(data["run"]) == 50 and 0 <= data["run"][0]["confidence"] <= 1
    typical = data["report"]["typical"]["sbytes"]
    assert typical["attack"] > typical["normal"]


def test_exported_site_is_complete(tmp_path):
    results = json.dumps({"1": {"report": {"accuracy": 1}, "run": [{"label": 1}]}, "2": {"report": None, "run": None}})
    names = export(tmp_path / "site", "/airs/", "/#project", results)
    assert {path.name for path in (tmp_path / "site").iterdir()} == set(names)
    page = (tmp_path / "site" / "index.html").read_text(encoding="utf-8")
    assert '<base href="/airs/">' in page and page.count('href="/#project"') == 2 and "airs.export adds" not in page
    assert json.loads((tmp_path / "site" / "data.json").read_text()) == json.loads(results)
    with pytest.raises(ValueError, match="airs.train"):
        export(tmp_path / "empty", "/", "/", json.dumps({"1": {"report": None, "run": None}}))
    assert not (tmp_path / "empty").exists()


def test_dashboard_pages():
    server = ThreadingHTTPServer(("127.0.0.1", 0), dashboard.Handler)
    Thread(target=server.serve_forever, daemon=True).start()
    address = f"http://127.0.0.1:{server.server_port}"
    try:
        for page in dashboard.PAGES:
            assert urlopen(address + page).status == 200
        with pytest.raises(HTTPError):
            urlopen(address + "/../model.py")
    finally:
        server.shutdown()
        server.server_close()
