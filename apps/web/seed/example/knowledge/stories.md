title: Example Co stories
kind: work

# Example Co stories

A made-up record for the example candidate. It shows the conventions Kestrel reads: a finder that says
which story answers which question, a CAUTION line under anything not confirmed, a "Limits" section per
story, and a list of facts that are not settled yet.

## Story finder

| If they ask about | Lead with | Backups |
| --- | --- | --- |
| Using data to change a decision; metrics | S1 | S2 |
| A mistake or a failure | S2 | |
| Working with stakeholders; conflict | S3 | S1 |

## 1. The weekly revenue dashboard

### Headline

I built the weekly revenue dashboard that 40 managers at Example Co use, and it replaced six spreadsheets that never agreed with each other.

### The full story

Regional managers each kept their own revenue spreadsheet, so the Monday meeting started with an argument about whose number was right. I interviewed eight of them, found that the disagreement came from three different definitions of a refund, and got finance to sign off one definition. I wrote the SQL model on top of the orders table and built the dashboard in Tableau. The Monday meeting went from 60 minutes to 25.

CAUTION: the 25-minute figure is my own estimate from the calendar, not a measured number.

### Limits and what not to claim

- I built the model and the dashboard. The data warehouse itself was the data engineering team's.

## 2. The churn report that was wrong

### Headline

I shipped a churn report that double-counted customers who changed plans, and I caught it myself two weeks later.

### The full story

The report said churn had risen to 9%. Sales had already started a win-back campaign on the strength of it. When I reconciled the report against billing I found plan changes were being counted as a cancellation plus a new signup. The real figure was 6%. I told the sales lead the same day, corrected the report, and added a reconciliation check against billing that runs before every refresh.

## 3. The forecast nobody wanted

### Headline

The head of sales wanted a forecast that matched the target. I showed her the range the data supported and we agreed to publish both the target and the forecast.

### The full story

The pipeline data supported a forecast about 12% under target. I walked her through the three deals the gap depended on rather than arguing about the model. She kept the target and I kept the forecast, and both went on the same slide with the three deals named.

## Facts to reconcile

| Fact | Values | What this book uses |
| --- | --- | --- |
| Managers using the dashboard | Resume: 40. An older note: 55 | 40 |
