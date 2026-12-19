// A sample guide/lumid-101.yaml, shaped like the onboarding app's (plan 1b, contract "Guide spec").
// Used by the tests (src/lib/guide.test.ts) and the screenshot harness (e2e/guide-rail-mock.mjs).
// The onboarding app owns the real file; this copy is NOT read in production. Workflow and
// experiment ids are the plan's names and may differ from what the app ships.

export const LUMID_101_YAML = `id: lumid-101
title: Your first AI scientist
app: onboarding
chapters:
- id: idea
  title: The idea
  minutes: 5
  steps:
  - id: read-idea
    title: Read the one-page idea
    say: "A workflow is research in four stages: observe, hypothesize, act, analyze. You improve it by running versions of it against each other."
    done_when: {manual: true}
    then: "You should now see the four stage words on every example's graph."
    link: ui/ch0.md
- id: setup
  title: Set up
  minutes: 5
  steps:
  - id: cc-token
    title: Set up this computer
    say: "Open Claude Code from the app and paste the first block. It makes one token and connects Claude Code to Lumid."
    show: {target: claude_code.button}
    done_when: {cc_token_exists: true}
    then: "You should now see a Claude Code token listed under Account, Tokens."
    cli: "claude mcp list"
  - id: install
    title: Install the app
    say: "Install the app. It holds the four examples you will run."
    show: {target: app.install}
    do: {install: true}
    done_when: {installed: true}
    then: "You should now see the app in My Apps."
    cli: "app_get ref=app:onboarding"
  - id: check-setup
    title: Check my setup
    say: "Run Check my setup. It confirms your account can start sandboxes and call a model, with no keys of your own."
    show: {target: workflow.run, workflow: check_setup}
    do: {run: check_setup}
    done_when: {run_succeeded: check_setup}
    then: "You should now see a green run with three ticks."
    cli: "workflow_run ref=workflow:onboarding/check_setup wait_sec=120"
- id: operate
  title: Run the four examples
  minutes: 60
  steps:
  - id: run-consulting
    title: Solve a consulting case
    say: "Press Run. An AI answers a real consulting case in a sandbox, then a separate grader scores it."
    show: {target: workflow.run, workflow: solve_case}
    do: {run: solve_case, inputs: {case: "001"}}
    done_when: {run_scored: solve_case}
    then: "You should now see four lit boxes, the last one marked measurement."
    cli: "workflow_run ref=workflow:onboarding/solve_case wait_sec=300"
  - id: see-stage
    title: Open a stage
    say: "Click the Act box on the graph. It shows what the agent wrote in that stage."
    show: {target: workflow.stage, workflow: solve_case}
    done_when: {stage_seen: solve_case}
    then: "You should now see the stage's own output beside the graph."
  - id: run-polar
    title: Speed up a numeric kernel
    say: "Run the polar_express example. The agent edits one Python file and the official evaluator times it."
    show: {target: workflow.run, workflow: polar_express}
    do: {run: polar_express}
    done_when: {run_scored: polar_express}
    then: "You should now see a speed score from the measurement stage."
    cli: "workflow_run ref=workflow:onboarding/polar_express wait_sec=600"
  - id: run-tweets
    title: Turn tweets into a trading signal
    say: "Run the tweets example. A small open model scores today's tweets on a GPU, and Quant Research's backtest judges the signal."
    show: {target: workflow.run, workflow: tweet_signal}
    do: {run: tweet_signal}
    done_when: {run_scored: tweet_signal}
    then: "You should now see a backtest result named in the measurement box."
    cli: "workflow_run ref=workflow:onboarding/tweet_signal wait_sec=1200"
  - id: run-chem
    title: Find a reaction path
    say: "Run the chemistry example. The agent drives a simulator that runs on a GPU, and a grader checks six properties."
    show: {target: workflow.run, workflow: chem_multistep}
    do: {run: chem_multistep}
    done_when: {run_scored: chem_multistep}
    then: "You should now see six checks in the result."
    cli: "workflow_run ref=workflow:onboarding/chem_multistep wait_sec=1800"
  - id: why-score
    title: Ask why it scored that
    say: "Open the latest result and press a why chip. The chat answers from the run's own stage output."
    show: {target: run.why, workflow: solve_case}
    done_when: {manual: true}
    then: "You should now see an answer that cites the run."
- id: implement
  title: Make your own workflow
  minutes: 20
  steps:
  - id: clone-push
    title: Push a draft branch
    say: "In Claude Code, copy an example into a workflow of your own and push it to a cc/ branch."
    show: {target: claude_code.button}
    done_when: {git_pushed: "cc/*"}
    then: "You should now see the branch named in the app's header."
    cli: "git push origin HEAD:cc/my-first"
  - id: draft-run
    title: Run your draft
    say: "Run your copy at its branch. Nothing on main changes until you merge."
    show: {target: workflow.run, workflow: solve_case}
    done_when: {draft_run: solve_case}
    then: "You should now see a run labelled draft."
    cli: "workflow_run ref=workflow:onboarding/solve_case git_ref=cc/my-first"
- id: evolve
  title: Improve it with an experiment
  minutes: 30
  steps:
  - id: open-experiments
    title: Open Experiments
    say: "An experiment runs two versions of a workflow and compares them on one number."
    show: {target: experiments.tab}
    do: {open: experiments.tab}
    done_when: {manual: true}
    then: "You should now see the tweets experiment with its signal-free control."
  - id: verdict
    title: Read the verdict
    say: "Ask Claude Code for a better prompt, run the experiment, and read which version wins."
    show: {target: experiments.verdict, experiment: tweet_prompt}
    done_when: {experiment_verdict: tweet_prompt}
    then: "You should now see a winner, or that the two can't be told apart yet."
    cli: "/mcp__lumid__iterate ref=experiment:onboarding/tweet_prompt"
`;
