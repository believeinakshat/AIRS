<img src="docs/believe-in-akshat.svg" alt="Believe in Akshat" width="96">

# AIRS: Automated Incident Response System

Detects network attacks with a machine learning model trained on the UNSW-NB15 dataset, logs a response for each one, and shows the results on a dashboard. There are two versions of the model, and Optuna chooses the settings for both.

Related paper: [Automated Incident Response System for Cybersecurity Threat Mitigation](https://doi.org/10.1007/978-3-032-06694-7_50) (Springer, ICT4SD 2025).

The idea, the steps, the colours and the tools: [how it was made](docs/how-it-was-made.md).

## Results

Each version is scored once on a file it did not learn from. The two versions use different files, so **the rows below cannot be compared with each other**.

| | Learns from | Tested on | Accuracy | Precision | Recall | F1 | ROC-AUC | False alarm rate | Fuzzers caught |
|---|---|---|---|---|---|---|---|---|---|
| **Version 1** (default): Random Forest, 10 features | 82,332 | 175,341 | 90.1% | 98.6% | 86.6% | 92.2% | 0.977 | 2.6% | 26.6% |
| **Version 2:** gradient boosting, 15 features | 95,354 unique of 175,341 | 82,332 | 86.4% | 81.3% | 97.7% | 88.8% | 0.981 | 27.5% | 84.7% |

For a fair comparison, version 1's recipe was also trained on the larger file and tested on the smaller one:

| Same files, 50% alert level | Accuracy | Recall | False alarm rate | ROC-AUC | Fuzzers caught |
|---|---|---|---|---|---|
| Version 1's recipe | 89.5% | 97.8% | 20.7% | 0.983 | 86.6% |
| Version 2 | 86.4% | 97.7% | 27.5% | 0.981 | 84.7% |

Version 2 does not beat version 1's recipe at this level, so version 1 stays the default. Both miss few attacks on these files but raise many false alarms, and a higher alert level reduces them. At 95%, version 2 catches 87.8% of attacks with a 2.6% false alarm rate.

About 19% of the smaller file's rows also appear in the larger file. On the 67,071 rows that do not, version 2 scores 85.2%. The smaller file was also used in earlier experiments with version 2, so its score may be slightly optimistic.

Full figures: [`reports/metrics.json`](reports/metrics.json) and [`reports/metrics_v2.json`](reports/metrics_v2.json).

ROC-AUC is calculated from the model's confidence. The original notebook calculated it from yes/no answers, so the two figures are not comparable.

## Set up

Tested with Python 3.12.

```
python -m venv .venv
.venv\Scripts\activate          # Windows
source .venv/bin/activate       # macOS or Linux
pip install -r requirements.txt
```

Download `UNSW_NB15_training-set.csv` and `UNSW_NB15_testing-set.csv` from the [UNSW-NB15 page](https://research.unsw.edu.au/projects/unsw-nb15-dataset) and put them in a folder named `data`.

Some copies of the dataset have these two file names swapped. This project expects the training file to have 82,332 rows and the testing file 175,341. Version 2 learns from the larger one, so it uses them the other way round.

## Use

```
python -m airs.train                                      # choose settings, train, score
python -m airs.detect data/UNSW_NB15_testing-set.csv      # check 1,000 random connections
python -m airs.dashboard                                  # replay that run at http://127.0.0.1:8050
python -m airs.retrain new_labelled_traffic.csv           # keeps the new model only if it is as good
python -m airs.export ../Portfolio/public/airs            # copy the dashboard into a website
python -m pytest                                          # quick tests, no dataset needed
```

`train`, `detect` and `retrain` use version 1. Add `--version 2` for version 2, and check `data/UNSW_NB15_training-set.csv` with it, because it learned from the other file. The dashboard shows whichever versions have been trained and lets you switch between them.

## How it works

1. **Preparation:** version 1 uses ten traffic features, with SMOTE to balance the two classes. Version 2 uses the 15 that mattered most on held-back training rows, learns from each repeated connection once, and gives both classes equal weight. It leaves out the time-to-live columns, which may only reflect the lab network. Text codes and scaling are learned from the training file and saved with the model, so new traffic is prepared the same way.
2. **Tuning:** Optuna compares 15 settings with 3-fold cross-validation inside the training file. Identical connections stay in the same fold. Chosen for version 1: `n_estimators=293`, `max_depth=28`, `min_samples_split=9`, `min_samples_leaf=2`, `max_features=sqrt`. Chosen for version 2: `max_iter=144`, `learning_rate=0.176`, `max_leaf_nodes=49`, `min_samples_leaf=11`, `l2_regularization=0.011`.
3. **Detection:** connections with an attack confidence of 50% or more raise an alert. Change this with `--threshold`.
4. **Response:** alerts are written to `reports/alerts.csv`.
5. **Dashboard:** replays the latest detection run. The Test results screen explains the scores as counts out of 100 and charts the effect of every alert level. Select a connection to see why it was flagged, change the sensitivity to see the trade-off, and reveal which answers were right. **Play mode** starts with three practice connections, then gives you 20 from that run to block or allow. Drag each one into the globe to allow it or throw it away to block it, or use the buttons or keys. Each round sets a goal based on your best result and compares your answers with the model's.

## Project layout

| Path | What it holds |
|---|---|
| `airs/model.py` | Both models and the columns they use |
| `airs/train.py`, `airs/retrain.py` | Choosing settings, training, scoring and updating |
| `airs/detect.py` | Checking connections and logging simulated blocks |
| `airs/dashboard.py`, `airs/web/` | The dashboard and Play mode |
| `airs/export.py` | Copies the dashboard and its saved results into a website |
| `reports/` | Test results for both versions |
| `research/` | The original notebooks, unchanged |
| `docs/` | The logo |
| `tests/` | Quick tests on made-up traffic |

The [playable copy on my portfolio](https://believeinakshat.vercel.app/#project-airs) is made with `airs.export`. Change the files here, then export again.

## Limits

- **Blocking is simulated.** Addresses are logged, and no firewall or network setting is changed.
- **It reads CSV files, not live traffic.** Connections need the UNSW-NB15 features that the chosen version uses.
- **Example addresses:** the training and test files contain no IP addresses, so the log uses ones reserved for documentation (`203.0.113.0/24`).
- This is a research project, not a replacement for a security product.
- Only load model files you created yourself, because joblib files can run code when opened.

## Original research code

The first notebooks are kept unchanged in [`research`](research). They have known problems that the code in `airs` fixes: detection compared the answers with `-1` and never reported an attack, live data was not prepared like the training data, settings were chosen on the test file, and the dashboard used made-up numbers. The original run scored 90.4% accuracy.
