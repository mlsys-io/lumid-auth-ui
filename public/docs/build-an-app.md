# Build an app in Studio: KOL Lab

A worked example, end to end in the Studio UI: a research app that asks **whose tweets lead a model to a better trade on a recorded Kalshi bitcoin market than the same model with no tweets, and than simply buying YES?**

Every screen below was taken by Playwright driving lum.id Studio (v0.5.837, 12 Dec 2026). Nothing was set through the API. Click a screenshot to see it full size.

| | |
|---|---|
| App | `kol-lab` |
| Workflow | `kol_propose`: Inputs → Markets → Tweets → Propose → Strategy → Backtest → Measure |
| Experiment | `kol_handle`, 6 versions |
| Measured by | Quant Research's **Backtest** service, `net_pnl_ticks` (higher is better) |

**One run = one KOL handle on one market day.**

- **Markets** picks the day's busiest resolved KXBTCD 5 pm strike from a recorded tape.
- **Tweets** reads the handle's tweets from the week before.
- **Propose**, a model step, chooses side, fair price, entry, size and exit.
- **Strategy** turns that into LQT strategy code.
- **Backtest** asks the Backtest service to replay the day's real trades, and reports net PnL after fees.

> **Before you start.** Python steps are offered to admins only (the step picker's **Code** group). The Backtest service allows 50 backtests per person in any rolling 24 hours, one running at a time. Repeating an identical strategy on the same tape is free.

## 1. Create the app

In the sidebar, under **Your Apps**, press **+** (New app) and fill in the form:

| Field | Value |
|---|---|
| Title | KOL Lab |
| What it researches | A KOL's tweets from the week before a market day shape how a model trades one recorded Kalshi bitcoin market. Quant Research's Backtest service measures the trade on recorded history. |
| Id | `kol-lab` (it can't change later) |

Press **Create app**. The app opens empty and private, with **Add a workflow**.

[![The New app form filled in for KOL Lab](/docs/img/build-an-app/01-new-app.webp)](/docs/img/build-an-app/01-new-app.webp)

[![The empty KOL Lab app](/docs/img/build-an-app/02-empty-app.webp)](/docs/img/build-an-app/02-empty-app.webp)

## 2. Start the workflow: goal and name

Press **Add a workflow**. The editor is one diagram on the left and a side panel on the right. With nothing selected, the panel holds the goal, compute and name.

| Field | Value |
|---|---|
| What should this workflow find out? | More net PnL after fees per market day than the same model with no tweets and than always buying YES, on replays real on every axis |
| Compute | Leave the app default |
| Name · Id | `kol_propose` |
| Name · Title | KOL proposes, backtest measures |

[![An empty New workflow editor](/docs/img/build-an-app/03-new-workflow.webp)](/docs/img/build-an-app/03-new-workflow.webp)

[![Goal and name filled in](/docs/img/build-an-app/10-settings.webp)](/docs/img/build-an-app/10-settings.webp)

## 3. Add the two inputs

Click the **Inputs** pill and press **Add an input** twice. Every run starts from these defaults. Each version of the experiment sets `handle` its own way.

| Input | Default |
|---|---|
| `market_day` | `2026-10-05` (any day from 26 Sep to 23 Nov 2026 with a recorded market) |
| `handle` | `none` (`none` = no tweets; `always` = the always-buy-YES control) |

[![The Inputs node with market_day and handle](/docs/img/build-an-app/11-inputs.webp)](/docs/img/build-an-app/11-inputs.webp)

## 4. Markets: the first Python step

1. Click **Add a step**. The picker lists services, AI & data ops and, at the bottom, **Code → Python**. Choose **Python**.
2. Set **Its name** to `markets` (click away to apply).
3. Press **Write the code**, select everything in the dialog, paste [`kol_propose_markets.py`](#kol_propose_marketspy) and press **Done**.
4. Under **Its inputs**, type `market_day` and press **Add**. It wires itself to **Input · market_day** because an input of that name exists.

[![The step picker](/docs/img/build-an-app/04-step-picker.webp)](/docs/img/build-an-app/04-step-picker.webp)

[![The code dialog with the Markets code pasted](/docs/img/build-an-app/07-code-dialog.webp)](/docs/img/build-an-app/07-code-dialog.webp)

[![Markets wired to market_day](/docs/img/build-an-app/12-markets.webp)](/docs/img/build-an-app/12-markets.webp)

## 5. Tweets: a step that reads another step

1. Press the small **+** on the Markets card, choose **Python**, name it `tweets` and paste [`kol_propose_tweets.py`](#kol_propose_tweetspy).
2. Add the inputs `handle` and `market_day`, which wire to the Inputs node, and `tape_from_ns`.
3. For `tape_from_ns`, set where it comes from to **Markets**, and its name to `tape_from_ns`.
4. Under **When it runs**, set **Time limit** to `120` s.

**Runs after: Markets** is ticked for you.

[![Tweets with three wired inputs](/docs/img/build-an-app/13-tweets.webp)](/docs/img/build-an-app/13-tweets.webp)

## 6. Propose: the model step

1. Press **+** on Tweets and choose **Model (chat)**. Name it `propose`.
2. **What to do**: paste the system prompt below.
3. **What it reads**: paste the prompt template below. It reads Tweets and Markets by name.
4. Open the fold under it and set **Model** `qwen3.8-27b`, **Max tokens** `4096`, **Temperature** `0.2`. It runs on lum.id/llm.
5. Set **Time limit** to `400` s.

> Keep curly braces out of **What to do**. The step formats its messages, so a literal brace fails it. That is why the prompt asks for “one JSON object” in words instead of showing one.

**What to do** (system):

```text
You decide how to trade ONE Kalshi yes/no bitcoin market for one day, using a KOL's tweets from the week before, or none. A tweet is never a signal itself; it can only shape your choices. Choose: side, yes or no, the outcome you back. fair, your probability from 0.01 to 0.99 that the market settles YES; start from the market's first traded price and move away from it only as far as the tweets justify. entry: now (at the first price), flow (when order flow breaks out your way), calm (only while flow is not toxic) or cheap (only at a price at least 3 cents better than your fair probability). conviction, 0 to 1, how strongly and consistently the tweets lean; it sets how easily flow and calm let you in. size: small, medium or large (10, 25 or 50 lots an order, up to 100, 200 or 400). exit: settle (hold to the 5 pm settlement), stop (leave if the price moves 15 cents against you, and stay out) or target (take a 15 cent gain, and stay out). Tweets mostly not about bitcoin or markets, or that disagree with each other, are weak evidence: keep fair near the first price and the size small. Use every option where it fits; do not default. Reply with one JSON object only, with the keys side, fair, entry, conviction, size, exit and why (one sentence naming what decided it).
```

**What it reads** (prompt):

```text
{{ steps.tweets.header }}
{{ steps.tweets.tweets_text }}

The strategy will trade this market (you do not pick it):
{{ steps.markets.markets_text }}
```

[![The Propose model step settings](/docs/img/build-an-app/14-propose.webp)](/docs/img/build-an-app/14-propose.webp)

## 7. Strategy and Backtest

**Strategy** (Python, [`kol_propose_strategy.py`](#kol_propose_strategypy)) turns the model's JSON into LQT strategy code. **Backtest** (Python, [`kol_propose_backtest.py`](#kol_propose_backtestpy)) asks the Backtest service to replay it.

| Step · input | Comes from |
|---|---|
| strategy · `proposal` | Propose → `result` |
| strategy · `handle` | Input · handle |
| backtest · `strategy_text`, `name` | Strategy → `strategy_text`, `strategy_name` |
| backtest · `symbol`, `tape_from_ns`, `until` | Markets → the same names |
| backtest · `market_day` | Input · market_day |
| backtest · Time limit | `300` s |

[![Strategy reads Propose's result](/docs/img/build-an-app/15-strategy.webp)](/docs/img/build-an-app/15-strategy.webp)

[![Backtest takes six inputs from three places](/docs/img/build-an-app/16-backtest.webp)](/docs/img/build-an-app/16-backtest.webp)

## 8. Say how a run is judged, then create

1. Click **Measure each run** → **Name the steps' own numbers**. Metric `net_pnl_ticks`, **higher is better**. The Backtest step reports the number; this node names it.
2. Under **Judging against the goal**, pick `net_pnl_ticks (higher is better)`.
3. Click empty canvas to check the whole graph, then press **Create workflow**.

[![The Measure node with net_pnl_ticks](/docs/img/build-an-app/17-measure.webp)](/docs/img/build-an-app/17-measure.webp)

[![The finished draft](/docs/img/build-an-app/18-whole-graph.webp)](/docs/img/build-an-app/18-whole-graph.webp)

[![The workflow on the research map, not run yet](/docs/img/build-an-app/19-created.webp)](/docs/img/build-an-app/19-created.webp)

## 9. Add the service and the experiment in Settings (YAML)

Four things have no form yet, so they go in the app's spec. Open **⋯** beside the app name → **Settings (YAML)**, make the edits below and press **Save**.

| What | Why it's YAML |
|---|---|
| The Backtest service | A Python step calls a shared service by a short name the app declares in `services:`. The workflow editor has no field for that. |
| The model's API timeout | `api: {timeout_sec: 360, retries: 1}` on Propose, so a slow model outlasts a wait in line. |
| Quote the day | The editor writes `market_day: 2026-10-05` without quotes, which YAML reads as a date. Quote it. |
| The experiment | New experiment can't yet offer the inputs of a workflow made of code steps, and has no baseline field. |

```yaml
# near the top, after the app's own fields
services:
  backtest: {use: quant-research.backtest}

# in the propose step's config
              api: {timeout_sec: 360, retries: 1}

# in the workflow's inputs
      market_day: "2026-10-05"

# replace  experiments: []
experiments:
  - id: kol_handle
    workflow: kol_propose
    question: Whose tweets lead the model to a better trade, day by day, than the same model with no tweets and than always buying YES?
    metric: {name: net_pnl_ticks, better: higher}
    baseline: no_tweets
    versions:
      - {id: no_tweets, description: "No tweets: the model decides from the market alone", inputs: {handle: none}}
      - {id: always_long, description: "Always long YES (control)", inputs: {handle: always}}
      - {id: elonmusk, description: "@elonmusk", inputs: {handle: elonmusk}}
      - {id: scottmelker, description: "@ScottMelker", inputs: {handle: ScottMelker}}
      - {id: cointelegraph, description: "@cointelegraph", inputs: {handle: cointelegraph}}
      - {id: lluciano_btc, description: "@lluciano_btc", inputs: {handle: lluciano_btc}}
```

[![The app menu with Settings (YAML)](/docs/img/build-an-app/20-app-menu.webp)](/docs/img/build-an-app/20-app-menu.webp)

[![The spec editor with the experiment added](/docs/img/build-an-app/21-yaml-experiment.webp)](/docs/img/build-an-app/21-yaml-experiment.webp)

[![The map shows the KOL handle experiment with 6 versions](/docs/img/build-an-app/22-yaml-saved.webp)](/docs/img/build-an-app/22-yaml-saved.webp)

## 10. Run the experiment

Click the workflow on the map. Its panel's **Run versions ▾** lists **KOL handle**, plus **Run once, outside its experiments**. Or click the experiment and press **Run the 6 untried versions**.

Each version is one run on the Inputs node's `market_day`. To try another day, press **Edit** → Inputs → **Save changes**, then run again.

[![The workflow panel before any run](/docs/img/build-an-app/23-workflow-panel.webp)](/docs/img/build-an-app/23-workflow-panel.webp)

[![The Run versions menu](/docs/img/build-an-app/24-run-menu.webp)](/docs/img/build-an-app/24-run-menu.webp)

[![The experiment panel with Run the 6 untried versions](/docs/img/build-an-app/25-experiment-panel.webp)](/docs/img/build-an-app/25-experiment-panel.webp)

## The four step files

Each file is self-contained: it imports nothing from the app, so you can paste it into **Write the code** as it is. Each defines `run(**inputs) -> dict`, and what it returns goes to the steps after it.

### kol_propose_markets.py

`run(market_day)` → `symbol`, `tape_from_ns`, `until`, `first_price`, `markets_text`

```python
"""Market: the one recorded Kalshi market this run trades, the busiest settled BTC 5 pm ET strike on the
market day (by trade count, never by outcome). The snapshot below is frozen (tape_covered_v2 (2026-12-11)); how each
market settled is deliberately NOT stored, so the model can never see it. Its first trade is shown: it is
the first price the strategy can act on."""

import datetime as dt

VERSION = 'tape_covered_v2 (2026-12-11)'
# day, symbol, replay from (ns), replay until (epoch s), trades, covered trades, ofi_z points
MARKETS = [
    ('2026-09-26', 'KXBTCD-26SEP2617-T83999.99', 1790372401644071752, 1790456459, 16028, 15875, 118),
    ('2026-09-27', 'KXBTCD-26SEP2717-T84499.99', 1790485206022537453, 1790542858, 10723, 10467, 99),
    ('2026-09-28', 'KXBTCD-26SEP2817-T83499.99', 1790556001882615868, 1790629259, 17266, 17104, 100),
    ('2026-09-29', 'KXBTCD-26SEP2917-T83499.99', 1790637004735031238, 1790715639, 7198, 7045, 110),
    ('2026-09-30', 'KXBTCD-26SEP3017-T83499.99', 1790719204813141215, 1790802024, 6242, 6091, 111),
    ('2026-10-01', 'KXBTCD-26OCT0117-T84749.99', 1790874603301819189, 1790888434, 6571, 6203, 28),
    ('2026-10-02', 'KXBTCD-26OCT0217-T84499.99', 1790461201518330946, 1790974857, 14803, 14652, 137),
    ('2026-10-03', 'KXBTCD-26OCT0317-T84749.99', 1790986203564252028, 1791061258, 11872, 11715, 129),
    ('2026-10-04', 'KXBTCD-26OCT0417-T85749.99', 1791077407271141438, 1791147656, 10628, 10477, 109),
    ('2026-10-05', 'KXBTCD-26OCT0517-T85749.99', 1791151803550810874, 1791234058, 10471, 10321, 92),
    ('2026-10-06', 'KXBTCD-26OCT0617-T85499.99', 1791255003473961853, 1791320455, 7386, 7184, 110),
    ('2026-10-07', 'KXBTCD-26OCT0717-T83499.99', 1791360605215630383, 1791406853, 6706, 6535, 80),
    ('2026-10-08', 'KXBTCD-26OCT0817-T81749.99', 1791428404991565825, 1791493259, 11661, 11492, 51),
    ('2026-10-09', 'KXBTCD-26OCT0917-T82499.99', 1791432607039101288, 1791579657, 10975, 10466, 99),
    ('2026-10-10', 'KXBTCD-26OCT1017-T82999.99', 1791624004002229802, 1791666059, 13343, 12808, 77),
    ('2026-10-11', 'KXBTCD-26OCT1117-T83499.99', 1791691803088046760, 1791752445, 10374, 9895, 108),
    ('2026-10-12', 'KXBTCD-26OCT1217-T82999.99', 1791785404686230759, 1791838859, 13217, 13055, 76),
    ('2026-10-13', 'KXBTCD-26OCT1317-T83249.99', 1791852603602699115, 1791925240, 10722, 10465, 116),
    ('2026-10-14', 'KXBTCD-26OCT1417-T81749.99', 1791988805241014007, 1792011659, 10610, 10229, 45),
    ('2026-10-15', 'KXBTCD-26OCT1517-T81999.99', 1792042204178324678, 1792098059, 10485, 10194, 63),
    ('2026-10-16', 'KXBTCD-26OCT1617-T81499.99', 1791933604609687648, 1792184438, 14642, 14316, 163),
    ('2026-10-17', 'KXBTCD-26OCT1717-T81499.99', 1792186803543771709, 1792270852, 9831, 9670, 146),
    ('2026-10-18', 'KXBTCD-26OCT1817-T80749.99', 1792272003559945664, 1792357259, 10230, 9961, 103),
    ('2026-10-19', 'KXBTCD-26OCT1917-T81999.99', 1792371605439830868, 1792443629, 7249, 7055, 111),
    ('2026-10-20', 'KXBTCD-26OCT2017-T82749.99', 1792502405224619150, 1792530059, 9794, 9623, 49),
    ('2026-10-21', 'KXBTCD-26OCT2117-T84499.99', 1792578002664846839, 1792616452, 9006, 8741, 56),
    ('2026-10-22', 'KXBTCD-26OCT2217-T81249.99', 1792651802162258319, 1792702838, 7716, 7558, 53),
    ('2026-10-23', 'KXBTCD-26OCT2317-T81499.99', 1792270803304895093, 1792789258, 9966, 9808, 190),
    ('2026-10-24', 'KXBTCD-26OCT2417-T80499.99', 1792794602259117735, 1792875659, 11145, 10843, 132),
    ('2026-10-25', 'KXBTCD-26OCT2517-T80499.99', 1792886405067124544, 1792962049, 8349, 8197, 128),
    ('2026-10-26', 'KXBTCD-26OCT2617-T79749.99', 1792977604220159387, 1793048457, 10181, 10029, 106),
    ('2026-10-27', 'KXBTCD-26OCT2717-T80499.99', 1793070604869177257, 1793134851, 6960, 6777, 58),
    ('2026-10-28', 'KXBTCD-26OCT2817-T81199.99', 1793211604701062485, 1793221259, 6007, 5657, 19),
    ('2026-10-29', 'KXBTCD-26OCT2917-T80249.99', 1793242811493779129, 1793307596, 7939, 7784, 94),
    ('2026-10-30', 'KXBTCD-26OCT3017-T76999.99', 1793020204549294804, 1793394055, 11594, 11417, 135),
    ('2026-10-31', 'KXBTCD-26OCT3117-T77499.99', 1793407803218656345, 1793480459, 7708, 7546, 114),
    ('2026-11-01', 'KXBTCD-26NOV0117-T77749.99', 1793490604687859928, 1793570449, 8537, 8385, 138),
    ('2026-11-02', 'KXBTCD-26NOV0217-T76749.99', 1793619003610811427, 1793656849, 11685, 11337, 47),
    ('2026-11-03', 'KXBTCD-26NOV0317-T77999.99', 1793704205517412911, 1793743258, 7743, 7571, 46),
    ('2026-11-04', 'KXBTCD-26NOV0417-T79999.99', 1793789404351826892, 1793829652, 8947, 8792, 61),
    ('2026-11-05', 'KXBTCD-26NOV0517-T75749.99', 1793894408099900596, 1793916059, 11517, 10670, 44),
    ('2026-11-06', 'KXBTCD-26NOV0617-T75999.99', 1793743803723114740, 1794002453, 7263, 6959, 151),
    ('2026-11-07', 'KXBTCD-26NOV0717-T75499.99', 1794010806250565860, 1794088853, 7063, 6900, 127),
    ('2026-11-08', 'KXBTCD-26NOV0817-T75499.99', 1794097204454136361, 1794175219, 7762, 7600, 137),
    ('2026-11-09', 'KXBTCD-26NOV0917-T74999.99', 1794187805301569358, 1794261647, 8478, 8261, 84),
    ('2026-11-10', 'KXBTCD-26NOV1017-T73749.99', 1794322208379318420, 1794348059, 9414, 9174, 43),
    ('2026-11-11', 'KXBTCD-26NOV1117-T74499.99', 1794389403594553097, 1794434459, 12868, 12579, 56),
    ('2026-11-12', 'KXBTCD-26NOV1217-T71499.99', 1794489603647489951, 1794520859, 10503, 10335, 49),
    ('2026-11-13', 'KXBTCD-26NOV1317-T68499.99', 1794478208263033304, 1794607259, 14152, 13968, 121),
    ('2026-11-14', 'KXBTCD-26NOV1417-T64499.99', 1794667205739141436, 1794693655, 11550, 11249, 39),
    ('2026-11-15', 'KXBTCD-26NOV1517-T64999.99', 1794702602726467202, 1794780059, 15406, 15247, 101),
    ('2026-11-16', 'KXBTCD-26NOV1617-T65249.99', 1794790808634612366, 1794866459, 13481, 13285, 64),
    ('2026-11-17', 'KXBTCD-26NOV1717-T64249.99', 1794888006107957157, 1794952857, 14092, 13927, 68),
    ('2026-11-18', 'KXBTCD-26NOV1817-T62249.99', 1795013406566020571, 1795039259, 10062, 9705, 43),
    ('2026-11-19', 'KXBTCD-26NOV1917-T61499.99', 1795075805823368189, 1795125659, 11460, 11306, 40),
    ('2026-11-20', 'KXBTCD-26NOV2017-T58999.99', 1794777603797639278, 1795212059, 17446, 17248, 90),
    ('2026-11-21', 'KXBTCD-26NOV2117-T60249.99', 1795230603796169911, 1795298441, 6333, 6165, 57),
    ('2026-11-22', 'KXBTCD-26NOV2217-T60999.99', 1795324203525632555, 1795384859, 7217, 6875, 101),
    ('2026-11-23', 'KXBTCD-26NOV2317-T61249.99', 1795407004502018680, 1795471258, 9638, 9462, 71),
]
# day -> (first trade at or after the replay start: epoch ns, YES price in ticks; 10000 = $1)
FIRST_PRINT = {
    '2026-09-26': (1790372426000000000, 3800),
    '2026-09-27': (1790485326000000000, 3800),
    '2026-09-28': (1790557054000000000, 7200),
    '2026-09-29': (1790637109000000000, 4900),
    '2026-09-30': (1790719243000000000, 4900),
    '2026-10-01': (1790874624000000000, 2400),
    '2026-10-02': (1790465958000000000, 5000),
    '2026-10-03': (1790986351000000000, 3300),
    '2026-10-04': (1791077940000000000, 800),
    '2026-10-05': (1791152149000000000, 6400),
    '2026-10-06': (1791255029000000000, 5400),
    '2026-10-07': (1791360657000000000, 7100),
    '2026-10-08': (1791428763000000000, 8700),
    '2026-10-09': (1791432625000000000, 5800),
    '2026-10-10': (1791624065000000000, 3400),
    '2026-10-11': (1791691868000000000, 1200),
    '2026-10-12': (1791785782000000000, 7800),
    '2026-10-13': (1791852736000000000, 900),
    '2026-10-14': (1791988872000000000, 5400),
    '2026-10-15': (1792042240000000000, 3000),
    '2026-10-16': (1791954733000000000, 7900),
    '2026-10-17': (1792187059000000000, 5800),
    '2026-10-18': (1792272197000000000, 8300),
    '2026-10-19': (1792371620000000000, 5400),
    '2026-10-20': (1792503420000000000, 800),
    '2026-10-21': (1792578147000000000, 1200),
    '2026-10-22': (1792652117000000000, 8700),
    '2026-10-23': (1792270908000000000, 5300),
    '2026-10-24': (1792794757000000000, 8400),
    '2026-10-25': (1792886499000000000, 6100),
    '2026-10-26': (1792977842000000000, 5900),
    '2026-10-27': (1793071106000000000, 2100),
    '2026-10-28': (1793211661000000000, 1700),
    '2026-10-29': (1793242883000000000, 4100),
    '2026-10-30': (1793022478000000000, 7700),
    '2026-10-31': (1793407811000000000, 4200),
    '2026-11-01': (1793491139000000000, 3600),
    '2026-11-02': (1793619186000000000, 8400),
    '2026-11-03': (1793704275000000000, 2600),
    '2026-11-04': (1793789405000000000, 800),
    '2026-11-05': (1793894409000000000, 5800),
    '2026-11-06': (1793744234000000000, 7200),
    '2026-11-07': (1794011066000000000, 7500),
    '2026-11-08': (1794097517000000000, 5900),
    '2026-11-09': (1794187825000000000, 4300),
    '2026-11-10': (1794322632000000000, 7000),
    '2026-11-11': (1794390441000000000, 2100),
    '2026-11-12': (1794489628000000000, 8000),
    '2026-11-13': (1794488944000000000, 9600),
    '2026-11-14': (1794667248000000000, 8800),
    '2026-11-15': (1794702621000000000, 2900),
    '2026-11-16': (1794790837000000000, 4200),
    '2026-11-17': (1794888114000000000, 7100),
    '2026-11-18': (1795013501000000000, 8200),
    '2026-11-19': (1795083674000000000, 9500),
    '2026-11-20': (1794781927000000000, 9200),
    '2026-11-21': (1795230702000000000, 600),
    '2026-11-22': (1795324379000000000, 800),
    '2026-11-23': (1795407082000000000, 4900),
}


def _hm(epoch_s: float) -> str:
    return dt.datetime.fromtimestamp(epoch_s, dt.timezone.utc).strftime("%d %b %H:%M")


def run(market_day: str = "", **_):
    m = next((x for x in MARKETS if x[0] == str(market_day)), None)
    if not m:
        raise ValueError(f"no recorded market on {market_day!r}; days: {MARKETS[0][0]} .. {MARKETS[-1][0]}")
    day, sym, from_ns, until, prints, covered, _ofi = m
    first_ns, first_ticks = FIRST_PRINT[day]
    strike = sym.rsplit("-T", 1)[-1]
    return {
        "market_day": day, "symbol": sym, "tape_from_ns": from_ns, "until": until, "first_price": first_ticks / 10000,
        "markets_text": (f"- {sym}: will bitcoin be above {strike} at 5 pm ET on {day}? Recorded tape "
                         f"{_hm(from_ns / 1e9)} – {_hm(until)} UTC, {prints:,} trades. Its first trade, "
                         f"{_hm(first_ns / 1e9)} UTC, was YES at {first_ticks / 100:.0f}¢ (the market's probability "
                         f"then: {first_ticks / 10000:.2f})."),
        "measured_on": f"{VERSION} · {sym}",
    }
```

### kol_propose_tweets.py

`run(handle, market_day, tape_from_ns)` → `header`, `tweets_text`

```python
"""Tweets: a KOL's substantive tweets from the Data Warehouse (news.kol_tweets), over the 7 days that end
before the market's replay starts, so nothing read was written while the strategy could trade. The 30 most
engaged are kept (ranked in SQL: the warehouse answers at most 200 rows), in time order."""

import datetime as dt
import hashlib
import html
import os
import re

import httpx

DAYS = 7
MAX_TWEETS = 30
_HANDLE = re.compile(r"^[A-Za-z0-9_]{1,30}$")


def _base() -> str:
    return (os.getenv("LUMID_IDENTITY_URL") or "https://lum.id").rstrip("/")


def _bearer() -> str:
    """The run's own credential (a scheduled run's bearer is refreshed before use)."""
    try:
        from sdk.ops.knowledge import _pat

        return _pat() or ""
    except Exception:  # noqa: BLE001
        return os.getenv("LUMID_PAT", "")


def data_query(sql: str, limit: int = 200) -> list[dict]:
    """A read-only SELECT on the Data Warehouse (FinData), as the run's user."""
    tok = _bearer()
    if not tok:
        raise RuntimeError("no Lumid credential in this run")
    r = httpx.post(
        f"{_base()}/api/v1/me/data-query",
        headers={"Authorization": f"Bearer {tok}"},
        json={"sql": sql, "limit": limit},
        timeout=60,
    )
    body = r.json() if r.content else {}
    if r.status_code >= 400 or body.get("ret_code", 0) != 0:
        raise RuntimeError(f"the warehouse refused the query: {body.get('message') or r.status_code}")
    return (body.get("data") or {}).get("rows") or []


def run(handle: str = "elonmusk", market_day: str = "", tape_from_ns=0, days: int = DAYS, **_):
    handle = str(handle or "").lstrip("@").strip()
    # The tweets end when the replay begins (the market's first covered print, which for some markets is
    # days before the market day), so nothing read was written while the strategy could already trade.
    replay_from = dt.datetime.fromtimestamp(int(float(tape_from_ns)) / 1e9, dt.timezone.utc).replace(second=0, microsecond=0)
    if handle.lower() in ("none", "always"):
        # The baseline (the model decides from the market alone) and the control (always long; the
        # proposal is not used). Neither reads tweets.
        return {"handle": handle.lower(), "since": "", "until": "", "tweets_found": 0, "tweets_used": 0,
                "slice_sha": "", "header": "No tweets are given for this version: decide from the market alone.",
                "tweets_text": "(none)", "measured_on": "no tweets (baseline or control)"}
    if not _HANDLE.match(handle):
        raise ValueError(f"handle {handle!r} is not an X handle")
    days = max(1, min(int(days or DAYS), 14))
    until = min(dt.datetime.fromisoformat(market_day).replace(tzinfo=dt.timezone.utc), replay_from)
    since = until - dt.timedelta(days=days)
    where = (f"lower(kol_username) = '{handle.lower()}' "
             f"AND created_at >= '{since.isoformat()}' AND created_at < '{until.isoformat()}' "
             "AND NOT coalesce(is_reply, false) AND length(text) > 60")
    # The warehouse answers at most 200 rows, so the ranking happens in SQL (2026-12-11 review: asking for
    # 500 in time order silently kept only the first 200 of a busy week, i.e. its first days).
    found = int((data_query(f"SELECT count(*) AS n FROM news.kol_tweets WHERE {where}") or [{"n": 0}])[0]["n"])
    if not found:
        # A version with no tweets is not evidence about a KOL: stop here rather than let the
        # model propose from nothing.
        raise ValueError(f"@{handle} posted nothing substantive from {since:%d %b %H:%M} to {until:%d %b %Y %H:%M} UTC "
                         "(no replies, more than 60 characters)")
    # The most-engaged ones, kept in time order (engagement chooses, it never reorders).
    top = data_query(
        "SELECT tweet_id, created_at, text, like_count, retweet_count, view_count FROM news.kol_tweets "
        f"WHERE {where} ORDER BY coalesce(like_count, 0) + 3 * coalesce(retweet_count, 0) DESC, tweet_id LIMIT {MAX_TWEETS}",
        limit=MAX_TWEETS)
    top = sorted(top, key=lambda r: str(r.get("created_at")))
    h = hashlib.sha256()
    for r in top:
        h.update(f"{r.get('tweet_id')}\n{r.get('text')}\n".encode())
    lines = [
        f"- {str(r.get('created_at'))[:16]} · {int(r.get('like_count') or 0):,} likes · "
        + " ".join(html.unescape(str(r.get("text") or "")).split()).replace("{", "(").replace("}", ")")[:280]
        for r in top
    ]
    return {
        "handle": handle,
        "since": since.strftime("%Y-%m-%d %H:%M"),
        "until": until.strftime("%Y-%m-%d %H:%M"),
        "tweets_found": found,
        "tweets_used": len(top),
        "header": (f"Tweets by @{handle}, {since:%Y-%m-%d %H:%M} to {until:%Y-%m-%d %H:%M} UTC, the {len(top)} most "
                   f"engaged of {found} (all written before the market below could trade):"),
        "slice_sha": h.hexdigest()[:16],
        "tweets_text": "\n".join(lines) if lines else f"(@{handle} posted nothing substantive in this window)",
        "measured_on": f"news.kol_tweets · @{handle} · {since:%d %b %H:%M} – {until:%d %b %Y %H:%M} UTC (before the replay starts)",
    }
```

### kol_propose_strategy.py

`run(proposal, handle)` → `strategy_text`, `strategy_name`

```python
"""Strategy: builds the .lqts strategy from the Propose step's choice. A tweet only chooses among fixed
building blocks — which side, when to enter, how big, how to get out — never code of its own. The
market is not chosen: it is the market day's busiest recorded market (the Markets step). Anything the
model got wrong is corrected here, and said.

The choice (2026-12-12, operator: "give the proposal more to choose from"):
  side       yes | no            back YES (buy it) or NO (sell YES short: a NO position)
  entry      now                 at the first price
             flow                when order flow breaks out your way (ofi_z past a threshold)
             calm                while flow is not toxic (vpin under a threshold)
             cheap               only at a price better than your own probability by 3¢
  fair       0.01 .. 0.99        your probability that YES settles (cheap uses it; always reported)
  conviction 0 .. 1              how easily flow / calm let you in (the threshold)
  size       small | medium | large      10 / 25 / 50 lots an order, up to 100 / 200 / 400
  exit       settle              hold to the 5 pm settlement
             stop                get out if the price goes 15¢ against your average; never back in
             target              take the profit at 15¢ in your favour; never back in

Thresholds come from conviction, inside the bands where the recorded signals separate behaviour
(swept 2026-12-11): ofi_z 2500-4000 (bolder = lower bar), vpin 3000-7000 (bolder = higher bar).
The control (handle "always") is this same builder at yes / now / medium / settle, so a version that
chooses exactly that shares its measurement.
"""

import json

SIDES = ("yes", "no")
ENTRIES = ("now", "flow", "calm", "cheap")
SIZES = {"small": (10, 100), "medium": (25, 200), "large": (50, 400)}
EXITS = ("settle", "stop", "target")
BAND = {"flow": (2500, 4000), "calm": (3000, 7000)}
EDGE, STOP, TARGET = 0.03, 0.15, 0.15
CONTROL = {"side": "yes", "entry": "now", "size": "medium", "exit": "settle", "conviction": 0.5, "fair": 0.5}
NEVER = 1000000000000  # bars_since(...) is i64::MAX until its condition first holds


def first_json(text: str) -> dict:
    """The first JSON object in a model's answer (it may wrap it in prose or a code fence)."""
    s = str(text or "")
    start = s.find("{")
    while start >= 0:
        depth = 0
        for i in range(start, len(s)):
            if s[i] == "{":
                depth += 1
            elif s[i] == "}":
                depth -= 1
                if depth == 0:
                    try:
                        obj = json.loads(s[start : i + 1])
                        if isinstance(obj, dict):
                            return obj
                    except ValueError:
                        break
        start = s.find("{", start + 1)
    return {}


def threshold_for(entry: str, conviction: float) -> int:
    if entry not in BAND:
        return 0
    lo, hi = BAND[entry]
    t = hi - (hi - lo) * conviction if entry == "flow" else lo + (hi - lo) * conviction
    return int(round(t / 50.0) * 50)


def _d(x: float) -> str:
    """A price as a DSL decimal literal (scaled to ticks by the compiler)."""
    return f"{x:.4f}".rstrip("0").rstrip(".") if x else "0.0"


def name_of(c: dict) -> str:
    """Named by the choice alone, so two versions that choose the same strategy on a day share one measurement."""
    bits = [c["side"], c["entry"]]
    if c["entry"] in BAND:
        bits.append(str(c["threshold"]))
    if c["entry"] == "cheap":
        bits.append(f"f{int(round(c['fair'] * 100))}")
    bits += [c["size"], c["exit"]]
    return "kol_" + "_".join(bits)


def build(c: dict) -> str:
    yes = c["side"] == "yes"
    lots, cap = SIZES[c["size"]]
    params = [f"size_lots: {lots}", f"cap: {cap}"]
    decls, guards = [], []
    if c["entry"] == "flow":
        params.append(f"threshold: {c['threshold']}")
        decls.append('signal ofi = signal("ofi_z")')
        enter = "ofi > params.threshold" if yes else "ofi < 0 - params.threshold"
    elif c["entry"] == "calm":
        params.append(f"threshold: {c['threshold']}")
        decls.append('signal tox = signal("vpin")')
        enter = "tox < params.threshold"
    elif c["entry"] == "cheap":
        params += [f"fair: {_d(c['fair'])}", f"edge: {_d(EDGE)}"]
        enter = "market.ask < params.fair - params.edge" if yes else "market.bid > params.fair + params.edge"
    else:
        enter = ""
    room = "position.net_lots < params.cap" if yes else "position.net_lots > 0 - params.cap"
    if c["exit"] == "stop":
        params.append(f"stop: {_d(STOP)}")
        out = ("position.net_lots > 0 && market.bid < position.avg_price - params.stop" if yes
               else "position.net_lots < 0 && market.ask > position.avg_price + params.stop")
    elif c["exit"] == "target":
        params.append(f"target: {_d(TARGET)}")
        out = ("position.net_lots > 0 && market.bid > position.avg_price + params.target" if yes
               else "position.net_lots < 0 && market.ask < position.avg_price - params.target")
    else:
        out = ""
    if out:
        decls.append(f"signal done = bars_since({out})")
    cond = " && ".join(x for x in (enter, room, f"done > {NEVER}" if out else "") if x)
    order = "buy params.size_lots lots @ market.ask" if yes else "sell params.size_lots lots @ market.bid"
    guards.append(f"  when {cond} {{\n    {order}\n  }}")
    if out:
        close = "sell position.net_lots lots @ market.bid" if yes else "buy abs(position.net_lots) lots @ market.ask"
        guards.append(f"  when {out} {{\n    {close}\n  }}")
    what = f"{'YES' if yes else 'NO'}, enter {c['entry']}, {c['size']}, exit {c['exit']}"
    body = [f"  # KOL-conditioned: {what}.", f"  params {{ {', '.join(params)} }}"]
    if decls:
        body.append("")
        body += [f"  {d}" for d in decls]
    body.append("")
    body.append("\n\n".join(guards))
    return f"strategy {c['name']} {{\n" + "\n".join(body) + "\n}"


def choose(raw: dict, fixes: list[str]) -> dict:
    def pick(key: str, allowed, default):
        v = str(raw.get(key) or "").strip().lower()
        if v not in allowed:
            fixes.append(f"{key} {v or '(none)'!r} → {default}")
            return default
        return v
    c = {"side": pick("side", SIDES, "yes"), "entry": pick("entry", ENTRIES, "now"),
         "size": pick("size", SIZES, "medium"), "exit": pick("exit", EXITS, "settle")}
    try:
        c["conviction"] = max(0.0, min(1.0, float(raw.get("conviction"))))
    except (TypeError, ValueError):
        c["conviction"] = 0.5
        fixes.append("conviction missing → 0.5")
    try:
        c["fair"] = round(max(0.01, min(0.99, float(raw.get("fair")))), 2)
    except (TypeError, ValueError):
        c["fair"] = 0.5
        if c["entry"] == "cheap":
            fixes.append("fair missing → 0.5")
    return c


def run(proposal: str = "", handle: str = "", **_):
    fixes: list[str] = []
    h = str(handle or "").lower()
    if h == "always":
        c = dict(CONTROL)
        raw = {"lean": "always long", "why": "control: always long YES, no signal"}
        fixes.append("control: yes / now / medium / settle, the proposal is not used")
    else:
        raw = first_json(proposal)
        if not raw:
            raise ValueError("the Propose step gave no JSON choice")
        c = choose(raw, fixes)
    c["threshold"] = threshold_for(c["entry"], c["conviction"])
    c["name"] = name_of(c)
    return {
        "strategy_text": build(c),
        "strategy_name": c["name"],
        "side": c["side"], "entry": c["entry"], "size": c["size"], "exit": c["exit"],
        "signal": {"flow": "ofi_z", "calm": "vpin"}.get(c["entry"], "none"),
        "threshold": c["threshold"], "conviction": c["conviction"], "fair": c["fair"],
        "lean": str(raw.get("lean") or ""),
        "why": str(raw.get("why") or "")[:400],
        "corrections": len(fixes),
        "corrected": "; ".join(fixes) if fixes else "none — the proposal was used as written",
    }
```

### kol_propose_backtest.py

`run(strategy_text, name, symbol, tape_from_ns, until, market_day)` → `net_pnl_ticks` and the other numbers

```python
"""Backtest: measures the strategy on the market day's market through the shared backtest service
(Quant Research's Backtest service, `quant-research.backtest`), the window pinned to the market's own
tape, so an identical strategy is answered from the stored result instead of queueing again.

What counts (2026-12-11 review): net PnL AFTER fees, and only from a replay that was real on every axis (recorded prices, recorded signals, settled against the real outcome). It is
split into what trading made and what holding into settlement made, because one position held into a
binary settlement can be nearly all of it.

Per lot (2026-12-12, operator: "add pnl per lot"): net PnL after fees divided by the lots OPENED, i.e. the
fills that grew the position (a buy while flat or long, a sell while flat or short; a fill that flips
the side counts only the part past flat). Closing fills are not counted, so a round trip is one lot,
not two (the old per-lot figure divided by both sides). With size a choice, this is the figure that
compares how well versions judged the market rather than how much they bet. Not reported when nothing
was opened, or when the receipt's fill list was cut short (fills_truncated).
"""

_REAL_REPLAY = ("pg_tape", "iceberg")
_REAL_SIGNALS = ("recorded",)
_REAL_SETTLEMENT = ("resolved",)
WAIT_S = 240
APP = "kol-lab"


def verdict(receipt: dict, reads_signals: bool = True) -> tuple[str, str]:
    """('real' | 'synthetic' | 'not_run' | 'unknown', why) from the receipt's replay block. A strategy that reads
    no signal (the always-long control) has no signal axis: the worker says `static` for it, which is not a fake."""
    if receipt.get("fill_status") == "backtest_skipped":
        return "not_run", str(receipt.get("reason") or "the backtest was skipped")
    replay, signals, settlement = receipt.get("replay"), receipt.get("signals"), receipt.get("settlement")
    if replay not in _REAL_REPLAY:
        return ("synthetic" if replay else "unknown"), f"prices: {replay or 'not said'} (not recorded tape)"
    if reads_signals and signals not in _REAL_SIGNALS:
        return "synthetic", f"recorded prices, but signals: {signals or 'not said'}"
    if settlement not in _REAL_SETTLEMENT:
        return "synthetic", f"recorded prices and signals, but settlement: {settlement or 'not said'}"
    if receipt.get("depth") == "unrecorded":
        return "synthetic", "the strategy read book depth that was never recorded"
    if not reads_signals:
        return "real", "recorded prices, no signal read, settled against the real outcome"
    return "real", "recorded prices, recorded signals, settled against the real outcome"


def opened_lots(fills: list) -> tuple[int, int]:
    """(lots opened, peak |position|) from the receipt's fills, in replay order."""
    pos = opened = peak = 0
    for f in fills:
        q = int(f.get("qty") or 0)
        d = q if str(f.get("side")).lower() == "buy" else -q
        if pos == 0 or (pos > 0) == (d > 0):
            opened += q
        elif abs(d) > abs(pos):
            opened += abs(d) - abs(pos)
        pos += d
        peak = max(peak, abs(pos))
    return opened, peak


def _one(strategy_text: str, name: str, m: dict) -> dict:  # m: symbol, tape_from_ns, until
    from sdk.ops.measure import measure, usage_of

    sym, until = m["symbol"], int(m["until"])
    window = int(until - m["tape_from_ns"] // 1_000_000_000) + 60
    resp = measure(
        "quant-research.backtest",
        {"name": name or "kol", "symbol": sym,
         "strategy": {"dsl": strategy_text, "symbol": sym, "until": until, "window_secs": window}},
        app=APP, workflow="kol_propose", wait_sec=WAIT_S,
    )
    status = resp.get("status")
    if status != "succeeded":
        why = resp.get("reason") or resp.get("error") or status or "no answer"
        if status in ("queued", "running", "waiting"):
            why = f"still {status} after {WAIT_S} s (the backtest service is busy)"
        raise RuntimeError(f"{sym} not measured: {why}")
    result = resp.get("result") or {}
    value = result.get("value") or {}
    rc = value.get("replay") if isinstance(value.get("replay"), dict) else {}
    kind, why = verdict(rc, reads_signals="signal(" in strategy_text)
    num = lambda k: float(rc.get(k)) if isinstance(rc.get(k), (int, float)) else 0.0  # noqa: E731
    gross, settle, fees = num("gross_realized_ticks"), num("settlement_realized_ticks"), num("fees_ticks")
    net = num("net_realized_ticks") if isinstance(rc.get("net_realized_ticks"), (int, float)) else gross - fees
    fills = rc.get("fills") if isinstance(rc.get("fills"), list) else None
    if fills is None or rc.get("fills_truncated"):
        opened, peak, per_lot_note = None, None, "fills not listed in full; per lot not reported"
    else:
        opened, peak = opened_lots(fills)
        per_lot_note = "" if opened else "nothing opened; per lot not reported"
    return {
        "opened": opened, "peak": peak, "per_lot_note": per_lot_note,
        "symbol": sym, "verdict": kind, "why": why, "claim_id": value.get("claim_id") or value.get("id"),
        "key": resp.get("key"), "reused": bool(result.get("reused")), "usage": usage_of(resp),
        "net": net, "trading": gross - settle, "settlement": settle, "fees": fees,
        "trades": rc.get("total_actions"), "lots": rc.get("filled_lots"), "max_drawdown": num("max_drawdown_ticks"),
    }


def run(strategy_text: str = "", name: str = "", symbol: str = "", tape_from_ns=0, until=0, market_day: str = "", **_):
    if not strategy_text:
        raise ValueError("the Strategy step gave no strategy")
    p = _one(strategy_text, name, {"symbol": symbol, "tape_from_ns": int(float(tape_from_ns)), "until": int(float(until))})
    out = {
        "market_day": market_day,
        "symbol": p["symbol"],
        "replay_verdict": p["verdict"],
        "replay_note": p["why"],
        "all_axes_real": 1.0 if p["verdict"] == "real" else 0.0,
        "claim_id": p["claim_id"],
        "measure_key": p["key"],
        "reused": p["reused"],
        "trades": int(p["trades"] or 0),
        "filled_lots": p["lots"],
        "lots_opened": p["opened"],
        "peak_position_lots": p["peak"],
        "measured_on": f"LQT replay of recorded {p['symbol']} (Quant Research Backtest)" + (" · reused from an identical run" if p["reused"] else ""),
        "usage": p["usage"],
    }
    numbers = {"net_pnl_ticks": p["net"], "trading_pnl_ticks": p["trading"], "settlement_pnl_ticks": p["settlement"],
               "fees_ticks": p["fees"], "max_drawdown_ticks": p["max_drawdown"]}
    if p["opened"]:
        numbers["pnl_per_lot_ticks"] = round(p["net"] / p["opened"], 1)
    if p["per_lot_note"]:
        out["per_lot_note"] = p["per_lot_note"]
    if p["verdict"] == "real":
        out.update(numbers)
    else:
        # Kept, but never under a performance name.
        out["not_performance"] = numbers
    return out
```
