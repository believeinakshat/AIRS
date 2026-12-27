# How A.I.R.S. was made

Spots network attacks, then dares you to do it.

| | |
|---|---|
| First version | January to July 2025 |
| Rebuilt | December 2026 |
| Design language | Dark sci-fi game |
| Published | Springer, ICT4SD 2025 |

## The idea

A network attack doesn't introduce itself. It hides among thousands of ordinary connections, and nobody can read them all. So a model reads them first and logs a response.

The game came later. An accuracy figure doesn't mean much until you've tried to beat it.

## How it got here

1. **Taught it to spot trouble.** A Random Forest, trained on the UNSW-NB15 dataset. SMOTE balanced the classes and Optuna chose the settings.
2. **Published, not just posted.** The paper was presented at ICT4SD 2025 and published by Springer.
3. **Took it apart again.** Awkward discovery: the old detector never raised an alert. Its settings were chosen on the test file, and the dashboard showed made-up numbers. All three had to go.
4. **Gave it a fair exam.** One attempt, on 175,341 connections it never learned from. It got 90.1% accuracy.
5. **Brought in a rival.** Gradient boosting tried the same files and didn't beat the first recipe. So the first one kept its job.
6. **Turned it into a game.** You get 20 real connections. Drag them into the globe to allow them, or throw them away to block them. Then see whether you beat the model.

## Ideas that didn't make it

- **Yellow and black, then neon pink and cyan.** Red and blue won because they mean something here. Red is an attack, blue is safe.
- **A clue that was too good.** Time-to-live values predict attacks well, but probably only because of how the lab network was set up. The second model has to manage without them.

## Colours and look

| Colour | Code | Used for |
|---|---|---|
| Page | `#020A18` | Background |
| Blue | `#0A9CF5` | Safe |
| Red | `#FF184C` | Attack, and the logo |
| Pink | `#FFCCDC` | Headings |
| Amber | `#FFC05C` | Missed attacks |

Always dark, with cut corners, like the screens in a sci-fi game. Font: Rajdhani and IBM Plex Sans.

## Tools

- **Model:** Python, scikit-learn, imbalanced-learn (SMOTE), Optuna, pandas, NumPy
- **Page and game:** HTML, CSS, JavaScript
- **Tests:** pytest
- **AI assistant:** Claude Code

## Skills it took

Machine learning, Cybersecurity, Fair testing, Research writing, Game design.

## Good to know

- Blocking is simulated. Nothing on a real network changes.
- It reads saved traffic files, not live traffic.
- It misses some attacks. The sneakiest kind, Fuzzers, was caught only about 27 times in 100.

## Credits

- [The paper on Springer](https://doi.org/10.1007/978-3-032-06694-7_50)
- [UNSW-NB15 dataset, by Nour Moustafa and Jill Slay](https://research.unsw.edu.au/projects/unsw-nb15-dataset)

---

[See this page on my portfolio](https://believeinakshat.vercel.app/made/index.html#airs). It's written from `src/made/projects.json` in the Portfolio repo, so change it there.
