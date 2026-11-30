name: Backfill Germany history (one-off)
# Start by hand from the Actions tab. Downloads Germany's hourly demand
# (with the four TSO areas) and generation mix from SMARD (Bundesnetzagentur)
# from 2015. About 12,000 small requests, so it takes one to two hours. The
# regular updates keep running; only the final save step waits its turn.
# Safe to re-run: stored data is merged. Type none to rebuild summaries only.
on:
  workflow_dispatch:
    inputs:
      datasets:
        description: "Comma-separated: demand, mix (or none)"
        required: true
        default: "demand,mix"
      first_year:
        description: "First year to fetch"
        required: true
        default: "2015"
permissions:
  contents: write
jobs:
  download:
    runs-on: ubuntu-latest
    timeout-minutes: 340
    env:
      PYTHONUNBUFFERED: "1"
    steps:
      - uses: actions/checkout@v5
        with:
          ref: main
      - uses: actions/setup-python@v6
        with:
          python-version: "3.12"
      - name: Download Germany history
        run: python scripts/de_backfill.py --datasets "${{ inputs.datasets }}" --first-year "${{ inputs.first_year }}"
      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: germany-data
          path: data/de
          retention-days: 7
  save:
    needs: download
    if: always()
    runs-on: ubuntu-latest
    timeout-minutes: 30
    concurrency:
      group: rte-data
      cancel-in-progress: false
    steps:
      - uses: actions/checkout@v5
        with:
          ref: main
      - uses: actions/setup-python@v6
        with:
          python-version: "3.12"
      - uses: actions/download-artifact@v4
        with:
          name: germany-data
          path: data/de
      - name: Build Germany summaries
        run: python scripts/de_backfill.py --datasets none
      - name: Save
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          git add data/de
          git diff --cached --quiet && { echo "No changes"; exit 0; }
          git commit -qm "Backfill Germany history"
          for attempt in 1 2 3; do
            git push origin HEAD:main && exit 0
            sleep 15
            git fetch origin main
            git rebase -X theirs origin/main || { git rebase --abort; exit 1; }
          done
          exit 1
