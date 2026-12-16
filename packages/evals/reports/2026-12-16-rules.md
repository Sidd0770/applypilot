# ApplyPilot eval report

- Date: 2026-12-16
- Fixtures: 6
- Systems: rules (baseline)

## Summary

| System | Detection | Fill accuracy | Auto-fill precision (n) | Hallucination | Open-ended recall | Coverage | Needs review | Safety violations | Latency p50 / p95 |
|---|---|---|---|---|---|---|---|---|---|
| rules (baseline) | 100.0% | 90.9% | 100.0% (66) | 0.0% | 100.0% | 72.9% | 29.2% | 0 | 23 ms / 55 ms |

**Metric definitions.** *Detection*: expected fields that were extracted. *Fill accuracy*: fields with a known profile value that received the right value. *Auto-fill precision*: of fields the agent would fill without review, share that were correct. *Hallucination*: fields whose value is NOT in the profile but got a value anyway (target: 0%). *Coverage*: extracted fields that received any value. *Needs review*: extracted fields flagged review / missing / draft. *Safety violations*: CAPTCHA/hidden/button elements extracted, passwords or consent boxes not skipped (target: 0).

## rules (baseline): per fixture

| Fixture | Platform | Detection | Fill accuracy | Hallucination | Latency |
|---|---|---|---|---|---|
| custom-widgets | ashby-like | 100.0% | 100.0% | 0.0% | 55 ms |
| greenhouse-basic | greenhouse | 100.0% | 100.0% | 0.0% | 15 ms |
| greenhouse-custom-q | greenhouse | 100.0% | 100.0% | 0.0% | 19 ms |
| lever-basic | lever | 100.0% | 100.0% | 0.0% | 23 ms |
| paraphrased-labels | custom | 100.0% | 58.8% | 0.0% | 24 ms |
| workday-like | workday-like | 100.0% | 100.0% | 0.0% | 37 ms |

### Failures (7)

| Fixture | Selector | Outcome | Expected | Got | Status | Reason |
|---|---|---|---|---|---|---|
| paraphrased-labels | `#b2` | missed | https://www.linkedin.com/in/jordan-rivera-example | ∅ | missing | no rule matched |
| paraphrased-labels | `#b3` | missed | https://jordanrivera.example.dev | ∅ | missing | no rule matched |
| paraphrased-labels | `#c1` | missed | University of Texas at Austin | ∅ | missing | no rule matched |
| paraphrased-labels | `#c2` | missed | Computer Science | ∅ | missing | no rule matched |
| paraphrased-labels | `#c3` | missed | Bachelor's degree | ∅ | missing | no rule matched |
| paraphrased-labels | `input[name=langs]` | missed | English, Spanish | ∅ | missing | no rule matched |
| paraphrased-labels | `#d1` | missed | Yes | ∅ | missing | no rule matched |
