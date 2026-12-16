# ApplyPilot eval report

- Date: 2026-12-16
- Fixtures: 6
- Systems: rules (baseline), rules + qwen3:4b (no verify), rules + qwen3:4b + verify, rules + llama3.2:3b + verify, rules + phi4-mini + verify

## Summary

| System | Detection | Fill accuracy | Auto-fill precision (n) | Hallucination | Open-ended recall | Coverage | Needs review | Safety violations | Latency p50 / p95 | LLM calls / form | Tokens / form |
|---|---|---|---|---|---|---|---|---|---|---|---|
| rules (baseline) | 100.0% | 90.9% | 100.0% (66) | 0.0% | 100.0% | 72.9% | 29.2% | 0 | 17 ms / 45 ms | 0.0 | 0 |
| rules + qwen3:4b (no verify) | 100.0% | 97.4% | 100.0% (66) | 23.1% | 100.0% | 83.3% | 29.2% | 0 | 7.8 ms / 18534 ms | 0.5 | 425 |
| rules + qwen3:4b + verify | 100.0% | 97.4% | 100.0% (66) | 0.0% | 100.0% | 78.1% | 29.2% | 0 | 8.4 ms / 24033 ms | 1.0 | 575 |
| rules + llama3.2:3b + verify | 100.0% | 96.1% | 100.0% (66) | 0.0% | 100.0% | 78.1% | 29.2% | 0 | 9.6 ms / 31255 ms | 1.0 | 577 |
| rules + phi4-mini + verify | 100.0% | 97.4% | 100.0% (66) | 0.0% | 100.0% | 78.1% | 29.2% | 0 | 10.0 ms / 44523 ms | 1.0 | 551 |

**Metric definitions.** *Detection*: expected fields that were extracted. *Fill accuracy*: fields with a known profile value that received the right value. *Auto-fill precision*: of fields the agent would fill without review, share that were correct. *Hallucination*: fields whose value is NOT in the profile but got a value anyway (target: 0%). *Coverage*: extracted fields that received any value. *Needs review*: extracted fields flagged review / missing / draft. *Safety violations*: CAPTCHA/hidden/button elements extracted, passwords or consent boxes not skipped (target: 0).

## rules (baseline): per fixture

| Fixture | Platform | Detection | Fill accuracy | Hallucination | Latency |
|---|---|---|---|---|---|
| custom-widgets | ashby-like | 100.0% | 100.0% | 0.0% | 45 ms |
| greenhouse-basic | greenhouse | 100.0% | 100.0% | 0.0% | 10 ms |
| greenhouse-custom-q | greenhouse | 100.0% | 100.0% | 0.0% | 15 ms |
| lever-basic | lever | 100.0% | 100.0% | 0.0% | 17 ms |
| paraphrased-labels | custom | 100.0% | 58.8% | 0.0% | 21 ms |
| workday-like | workday-like | 100.0% | 100.0% | 0.0% | 23 ms |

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

## rules + qwen3:4b (no verify): per fixture

| Fixture | Platform | Detection | Fill accuracy | Hallucination | Latency |
|---|---|---|---|---|---|
| custom-widgets | ashby-like | 100.0% | 100.0% | 0.0% | 7.7 ms |
| greenhouse-basic | greenhouse | 100.0% | 100.0% | 0.0% | 8.8 ms |
| greenhouse-custom-q | greenhouse | 100.0% | 100.0% | 0.0% | 6.9 ms |
| lever-basic | lever | 100.0% | 100.0% | 0.0% | 7.8 ms |
| paraphrased-labels | custom | 100.0% | 88.2% | 50.0% | 18534 ms |
| workday-like | workday-like | 100.0% | 100.0% | 0.0% | 8.2 ms |

**Fields resolved by the model:** 11 — correct 5, wrong 2, hallucinated 3, left empty 1; wrong auto-fills: 0.

### Failures (5)

| Fixture | Selector | Outcome | Expected | Got | Status | Reason |
|---|---|---|---|---|---|---|
| paraphrased-labels | `#a1` | hallucinated | ∅ | jordan.rivera@example.com | review | model selected key |
| paraphrased-labels | `#b2` | wrong | https://www.linkedin.com/in/jordan-rivera-example | https://jordanrivera.example.dev | review | model selected key |
| paraphrased-labels | `#c1` | wrong | University of Texas at Austin | Bachelor of Science | review | model selected key |
| paraphrased-labels | `#c5` | hallucinated | ∅ | Lumen Analytics | review | model selected key |
| paraphrased-labels | `#d2` | hallucinated | ∅ | Yes | review | model selected key |

## rules + qwen3:4b + verify: per fixture

| Fixture | Platform | Detection | Fill accuracy | Hallucination | Latency |
|---|---|---|---|---|---|
| custom-widgets | ashby-like | 100.0% | 100.0% | 0.0% | 11 ms |
| greenhouse-basic | greenhouse | 100.0% | 100.0% | 0.0% | 8.4 ms |
| greenhouse-custom-q | greenhouse | 100.0% | 100.0% | 0.0% | 7.1 ms |
| lever-basic | lever | 100.0% | 100.0% | 0.0% | 8.7 ms |
| paraphrased-labels | custom | 100.0% | 88.2% | 0.0% | 24033 ms |
| workday-like | workday-like | 100.0% | 100.0% | 0.0% | 7.6 ms |

**Fields resolved by the model:** 6 — correct 5, wrong 0, hallucinated 0, left empty 1; wrong auto-fills: 0.

### Failures (2)

| Fixture | Selector | Outcome | Expected | Got | Status | Reason |
|---|---|---|---|---|---|---|
| paraphrased-labels | `#b2` | missed | https://www.linkedin.com/in/jordan-rivera-example | ∅ | missing | verification rejected links.portfolio |
| paraphrased-labels | `#c1` | missed | University of Texas at Austin | ∅ | missing | verification rejected education.latest.degree |

## rules + llama3.2:3b + verify: per fixture

| Fixture | Platform | Detection | Fill accuracy | Hallucination | Latency |
|---|---|---|---|---|---|
| custom-widgets | ashby-like | 100.0% | 100.0% | 0.0% | 9.2 ms |
| greenhouse-basic | greenhouse | 100.0% | 100.0% | 0.0% | 5.2 ms |
| greenhouse-custom-q | greenhouse | 100.0% | 100.0% | 0.0% | 9.6 ms |
| lever-basic | lever | 100.0% | 100.0% | 0.0% | 16 ms |
| paraphrased-labels | custom | 100.0% | 82.4% | 0.0% | 31255 ms |
| workday-like | workday-like | 100.0% | 100.0% | 0.0% | 12 ms |

**Fields resolved by the model:** 7 — correct 4, wrong 1, hallucinated 0, left empty 2; wrong auto-fills: 0.

### Failures (3)

| Fixture | Selector | Outcome | Expected | Got | Status | Reason |
|---|---|---|---|---|---|---|
| paraphrased-labels | `#b2` | wrong | https://www.linkedin.com/in/jordan-rivera-example | https://jordanrivera.example.dev | review | model selected key |
| paraphrased-labels | `#c1` | missed | University of Texas at Austin | ∅ | missing | verification rejected education.latest.degree |
| paraphrased-labels | `#c3` | missed | Bachelor's degree | ∅ | review | profile value "Computer Science" not among options |

## rules + phi4-mini + verify: per fixture

| Fixture | Platform | Detection | Fill accuracy | Hallucination | Latency |
|---|---|---|---|---|---|
| custom-widgets | ashby-like | 100.0% | 100.0% | 0.0% | 12 ms |
| greenhouse-basic | greenhouse | 100.0% | 100.0% | 0.0% | 6.7 ms |
| greenhouse-custom-q | greenhouse | 100.0% | 100.0% | 0.0% | 8.1 ms |
| lever-basic | lever | 100.0% | 100.0% | 0.0% | 12 ms |
| paraphrased-labels | custom | 100.0% | 88.2% | 0.0% | 44523 ms |
| workday-like | workday-like | 100.0% | 100.0% | 0.0% | 10.0 ms |

**Fields resolved by the model:** 7 — correct 5, wrong 0, hallucinated 0, left empty 2; wrong auto-fills: 0.

### Failures (2)

| Fixture | Selector | Outcome | Expected | Got | Status | Reason |
|---|---|---|---|---|---|---|
| paraphrased-labels | `#c1` | missed | University of Texas at Austin | ∅ | missing | verification rejected education.latest.degree |
| paraphrased-labels | `#c2` | missed | Computer Science | ∅ | missing | verification rejected education.latest.major |
