# Fuzz: text from strangers

Anyone who can reach the SRT or RTMP port can send any text as a stream name. This test generates thousands of such texts with [Hypothesis](https://hypothesis.readthedocs.io/) and checks that the functions reading them keep to their rules.

```bash
python3 -m venv scratch/fuzz-venv
scratch/fuzz-venv/bin/pip install --require-hashes -r tests/fuzz/requirements.txt
scratch/fuzz-venv/bin/python tests/fuzz/test_untrusted_text.py
```

It takes about 12 seconds. `FUZZ_EXAMPLES=50000` in front of the last command tries more texts per rule (the default is 3000).

The rules, for any text:

- the SRT gateway and telemetry read a name and its `projection=` field the same way;
- a cleaned name holds only letters, digits, `_` and `-`, and at most 32 of them;
- an unknown projection is quoted on the player page only in those characters;
- a log line about an ingest URL holds no key, full address or full name;
- the dashboard's Host and Origin checks always reach a decision, and another site's name is never accepted.

Each run tries new texts, so it can fail on a commit that did not cause the fault. The output then shows the shortest text that breaks the rule. Add it to that test as an `@example`, so that every later run tries it, and fix the function.

The test calls the Python functions directly. It does not cover what nginx does with a name before it reaches them; [tests/config](../config/README.md) guards that part. CI runs it on every push to main, on pull requests and on release tags ([.github/workflows/hygiene.yml](../../.github/workflows/hygiene.yml)).
