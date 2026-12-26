"""Dashboard of the model's real test results and the latest detection run."""
import json
from pathlib import Path

import pandas as pd
import plotly.express as px
import plotly.graph_objects as go
from dash import Dash, dcc, html

from airs.detect import ALERTS_PATH
from airs.train import METRICS_PATH

INK, RED, BLUE = "#2b2d42", "#d90429", "#8d99ae"
NAMES = {
    "proto": "Protocol", "sbytes": "Bytes sent", "dbytes": "Bytes received", "spkts": "Packets sent",
    "dpkts": "Packets received", "ackdat": "Connection reply time", "ct_dst_ltm": "Recent, same destination",
    "ct_dst_sport_ltm": "Recent, same destination and port", "ct_dst_src_ltm": "Recent, same two addresses",
    "ct_flw_http_mthd": "Web request methods",
}
CARD = {"background": "white", "borderRadius": 16, "padding": 20}
GRID = {"display": "grid", "gridTemplateColumns": "repeat(auto-fit, minmax(min(100%, 420px), 1fr))", "gap": 16}


def tidy(figure: go.Figure, title: str) -> html.Div:
    figure.update_layout(
        margin=dict(l=10, r=10, t=10, b=10), height=340, font_color=INK,
        paper_bgcolor="white", plot_bgcolor="white", showlegend=False,
    )
    return html.Div([html.H2(title, style={"fontSize": 18, "margin": "0 0 12px"}), dcc.Graph(figure=figure, config={"displayModeBar": False})], style=CARD)


def number(label: str, value: float) -> html.Div:
    return html.Div([html.Div(f"{value:.1%}", style={"fontSize": 30, "fontWeight": 700}), html.Div(label)], style=CARD)


def confusion(counts: dict) -> go.Figure:
    grid = [[counts["normal_ok"], counts["false_alarms"]], [counts["missed"], counts["caught"]]]
    shares = [[value / sum(row) for value in row] for row in grid]
    text = [[f"{value:,}<br>{share:.1%}" for value, share in zip(*rows)] for rows in zip(grid, shares)]
    figure = go.Figure(go.Heatmap(
        z=shares, x=["Said normal", "Said attack"], y=["Really normal", "Really attack"],
        text=text, texttemplate="%{text}", textfont_color=INK, colorscale=[[0, "#edf2f4"], [1, BLUE]], zmin=0, zmax=1, showscale=False, hoverinfo="skip",
    ))
    return figure.update_yaxes(autorange="reversed")


def bars(values: dict, colour: str, axis: str, percent: bool = False) -> go.Figure:
    data = pd.Series(values).sort_values()
    text = [f"{value:.1%}" if percent else f"{value:.2f}" for value in data]
    figure = go.Figure(go.Bar(x=data.values, y=data.index, orientation="h", marker_color=colour, text=text, textposition="outside", cliponaxis=False))
    return figure.update_xaxes(title=axis, tickformat=".0%" if percent else None, range=[0, data.max() * 1.5], tickvals=[0, 0.5, 1] if percent else None)


def alert_cards(alerts: pd.DataFrame | None) -> list:
    if alerts is None:
        return [html.P("No detection run yet. Run 'python -m airs.detect data/UNSW_NB15_testing-set.csv' and reload.")]
    note = f"{len(alerts):,} connections flagged. Blocking is simulated: nothing on the network was changed."
    if len(alerts) and alerts["simulated_address"].all():
        note += " The dataset has no addresses, so example ones are used in the log."
    if alerts.empty:
        return [html.P(note)]
    spread = px.histogram(alerts, x="confidence", nbins=20, color_discrete_sequence=[RED], labels={"confidence": "Model confidence"})
    spread.update_yaxes(title="Alerts").update_xaxes(tickformat=".0%")
    protocols = alerts["proto"].value_counts().head(8).sort_values()
    by_protocol = go.Figure(go.Bar(x=protocols.values, y=protocols.index, orientation="h", marker_color=RED)).update_xaxes(title="Alerts")
    return [html.P(note), html.Div([tidy(spread, "How sure the model was"), tidy(by_protocol, "Alerts by protocol")], style=GRID)]


def layout(metrics_path: Path = METRICS_PATH, alerts_path: Path = ALERTS_PATH) -> html.Div:
    if not Path(metrics_path).exists():
        return html.Div("No results yet. Run 'python -m airs.train' first.", style={"padding": 24})
    report = json.loads(Path(metrics_path).read_text(encoding="utf-8"))
    alerts = pd.read_csv(alerts_path) if Path(alerts_path).exists() else None
    charts = [tidy(confusion(report["confusion"]), "Right and wrong answers")]
    if "attack_types" in report:
        detected = {f"{name} ({row['connections']:,})": row["detected"] for name, row in report["attack_types"].items()}
        charts.append(tidy(bars(detected, RED, "Attacks detected", percent=True), "Detection by attack type"))
    looked_at = {NAMES.get(name, name): value for name, value in report["importances"].items()}
    widest = tidy(bars(looked_at, BLUE, "Importance"), "What the model looks at most")
    widest.style = {**CARD, "gridColumn": "1 / -1"}
    charts.append(widest)
    return html.Div([
        html.H1("Automated Incident Response System", style={"margin": 0}),
        html.P(f"Tested on {report['dataset']['test_rows']:,} {report['dataset']['name']} connections that were not used for training or tuning."),
        html.Div([
            number("Accuracy", report["accuracy"]), number("Precision", report["precision"]), number("Recall", report["recall"]),
            number("F1 score", report["f1"]), number("False alarm rate", report["false_alarm_rate"]),
        ], style={**GRID, "gridTemplateColumns": "repeat(auto-fit, minmax(150px, 1fr))", "marginBottom": 16}),
        html.Div(charts, style=GRID),
        html.H1("Latest detection run", style={"marginTop": 32, "fontSize": 26}),
        *alert_cards(alerts),
    ], style={"maxWidth": 1240, "margin": "0 auto", "padding": 24, "color": INK, "fontFamily": "Manrope, Segoe UI, sans-serif"})


def create_app() -> Dash:
    app = Dash(__name__, title="AIRS dashboard")
    app.index_string = app.index_string.replace("<body>", '<body style="margin:0;background:#edf2f4">')
    app.layout = layout  # a function, so reloading the page shows the newest results
    return app


if __name__ == "__main__":
    create_app().run(debug=False)
