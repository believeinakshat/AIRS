# AIRS: Automated Incident Response System

Detects network attacks with a Random Forest classifier trained on the UNSW-NB15 dataset, logs a response for each one, and shows the results on a dashboard. SMOTE balances the two classes and Optuna chooses the model settings.

Related paper: [Automated Incident Response System for Cybersecurity Threat Mitigation](https://doi.org/10.1007/978-3-032-06694-7_50) (Springer, ICT4SD 2025).

## Results

Scored on the 175,341 connections in the test file, which are not used for training or for choosing settings.

| Accuracy | Precision | Recall | F1 | ROC-AUC | False alarm rate |
|---|---|---|---|---|---|
| 90.1% | 98.6% | 86.6% | 92.2% | 0.977 | 2.6% |

It caught 103,355 attacks, missed 15,986, and raised 1,447 false alarms. The hardest attack types were Fuzzers (27% caught) and Analysis (74% caught). Full figures are in [`reports/metrics.json`](reports/metrics.json).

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

Some copies of the dataset have these two file names swapped. The results above use a training file with 82,332 rows and a test file with 175,341 rows.

## Use

```
python -m airs.train                                      # choose settings, train, score
python -m airs.detect data/UNSW_NB15_testing-set.csv      # check 1,000 random connections
python -m airs.dashboard                                  # open http://127.0.0.1:8050
python -m airs.retrain new_labelled_traffic.csv           # keeps the new model only if it is as good
python -m pytest                                          # quick tests, no dataset needed
```

## How it works

1. **Preparation:** ten traffic features are used. Protocol codes and scaling are learned from the training file and saved with the model, so new traffic is prepared the same way.
2. **Tuning:** Optuna compares 15 settings with 3-fold cross-validation inside the training file. Identical connections stay in the same fold. Chosen: `n_estimators=293`, `max_depth=28`, `min_samples_split=9`, `min_samples_leaf=2`, `max_features=sqrt`.
3. **Detection:** connections with an attack confidence of 50% or more raise an alert. Change this with `--threshold`.
4. **Response:** alerts are written to `reports/alerts.csv`.

## Limits

- **Blocking is simulated.** Addresses are logged, and no firewall or network setting is changed.
- **It reads CSV files, not live traffic.** Connections need the ten UNSW-NB15 features.
- **Example addresses:** the training and test files contain no IP addresses, so the log uses ones reserved for documentation (`203.0.113.0/24`).
- This is a research project, not a replacement for a security product.
- Only load model files you created yourself, because joblib files can run code when opened.

## Original research code

The first notebooks are kept unchanged in [`research`](research). They have known problems that the code in `airs` fixes: detection compared the answers with `-1` and never reported an attack, live data was not prepared like the training data, settings were chosen on the test file, and the dashboard used made-up numbers. The original run scored 90.4% accuracy.
