# Code coverage

How much of the two Python programs, telemetry and the SRT gateway, the quick tests execute.

```bash
python3 -m venv scratch/coverage-venv
scratch/coverage-venv/bin/pip install --require-hashes -r tests/coverage/requirements.txt
PYTHON=scratch/coverage-venv/bin/python tests/coverage/run.sh
```

It runs the tests in `tests/telemetry`, `tests/projection`, `tests/loudness` and `tests/privacy` under [coverage.py](https://coverage.readthedocs.io/), prints a table and writes the source with every line marked to `scratch/coverage-report/html/`. The run takes about half a minute.

CI runs it on every push. The table is on the summary page of the `hygiene` run, and the marked source is attached to it. There is no minimum: the check fails when a test fails, never because of the figure.

On 29 December 2026 the figure was 51 % of statements and branches: 61 % of telemetry and 23 % of the gateway. The gateway is low because most of it handles a live stream, which only the end-to-end suites do, and they are not counted here. Counted by hand on 28 December, with those suites included, 81.5 % of the statements ran: 84 % of telemetry and 75 % of the gateway.
