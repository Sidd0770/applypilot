# ApplyPilot eval report

- Date: 2026-12-16
- Fixtures: 7
- Systems: rules (baseline), rules + qwen3:4b (no verify), rules + qwen3:4b + verify, rules + llama3.2:3b + verify, rules + phi4-mini + verify

## Summary

| System | Detection | Fill accuracy | Auto-fill precision (n) | Hallucination | Open-ended recall | Coverage | Needs review | Safety violations | Latency p50 / p95 | LLM calls / form | Tokens / form |
|---|---|---|---|---|---|---|---|---|---|---|---|
| rules (baseline) | 100.0% | 92.6% | 100.0% (83) | 0.0% | 100.0% | 75.9% | 26.7% | 0 | 18 ms / 49 ms | 0.0 | 0 |
| rules + qwen3:4b (no verify) | 100.0% | 97.9% | 100.0% (83) | 20.0% | 100.0% | 84.5% | 26.7% | 0 | 7.9 ms / 19238 ms | 0.6 | 451 |
| rules + qwen3:4b + verify | 100.0% | 97.9% | 100.0% (83) | 0.0% | 100.0% | 80.2% | 26.7% | 0 | 13 ms / 24053 ms | 1.0 | 580 |
| rules + llama3.2:3b + verify | 100.0% | 96.8% | 100.0% (83) | 0.0% | 100.0% | 80.2% | 26.7% | 0 | 10 ms / 30061 ms | 1.1 | 610 |
| rules + phi4-mini + verify | 100.0% | 97.9% | 100.0% (83) | 6.7% | 100.0% | 81.0% | 26.7% | 0 | 13 ms / 39685 ms | 1.1 | 588 |

**Metric definitions.** *Detection*: expected fields that were extracted. *Fill accuracy*: fields with a known profile value that received the right value. *Auto-fill precision*: of fields the agent would fill without review, share that were correct. *Hallucination*: fields whose value is NOT in the profile but got a value anyway (target: 0%). *Coverage*: extracted fields that received any value. *Needs review*: extracted fields flagged review / missing / draft. *Safety violations*: CAPTCHA/hidden/button elements extracted, passwords or consent boxes not skipped (target: 0).

## rules (baseline): per fixture

| Fixture | Platform | Detection | Fill accuracy | Hallucination | Latency |
|---|---|---|---|---|---|
| custom-widgets | ashby-like | 100.0% | 100.0% | 0.0% | 49 ms |
| greenhouse-basic | greenhouse | 100.0% | 100.0% | 0.0% | 11 ms |
| greenhouse-custom-q | greenhouse | 100.0% | 100.0% | 0.0% | 18 ms |
| lever-basic | lever | 100.0% | 100.0% | 0.0% | 16 ms |
| paraphrased-labels | custom | 100.0% | 58.8% | 0.0% | 23 ms |
| workday-hard | workday-like | 100.0% | 100.0% | 0.0% | 33 ms |
| workday-like | workday-like | 100.0% | 100.0% | 0.0% | 11 ms |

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
| custom-widgets | ashby-like | 100.0% | 100.0% | 0.0% | 8.8 ms |
| greenhouse-basic | greenhouse | 100.0% | 100.0% | 0.0% | 6.2 ms |
| greenhouse-custom-q | greenhouse | 100.0% | 100.0% | 0.0% | 7.9 ms |
| lever-basic | lever | 100.0% | 100.0% | 0.0% | 7.2 ms |
| paraphrased-labels | custom | 100.0% | 88.2% | 50.0% | 19238 ms |
| workday-hard | workday-like | 100.0% | 100.0% | 0.0% | 3038 ms |
| workday-like | workday-like | 100.0% | 100.0% | 0.0% | 6.8 ms |

**Fields resolved by the model:** 12 — correct 5, wrong 2, hallucinated 3, left empty 2; wrong auto-fills: 0.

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
| greenhouse-basic | greenhouse | 100.0% | 100.0% | 0.0% | 4.5 ms |
| greenhouse-custom-q | greenhouse | 100.0% | 100.0% | 0.0% | 13 ms |
| lever-basic | lever | 100.0% | 100.0% | 0.0% | 15 ms |
| paraphrased-labels | custom | 100.0% | 88.2% | 0.0% | 24053 ms |
| workday-hard | workday-like | 100.0% | 100.0% | 0.0% | 3195 ms |
| workday-like | workday-like | 100.0% | 100.0% | 0.0% | 7.9 ms |

**Fields resolved by the model:** 7 — correct 5, wrong 0, hallucinated 0, left empty 2; wrong auto-fills: 0.

### Failures (2)

| Fixture | Selector | Outcome | Expected | Got | Status | Reason |
|---|---|---|---|---|---|---|
| paraphrased-labels | `#b2` | missed | https://www.linkedin.com/in/jordan-rivera-example | ∅ | missing | verification rejected links.portfolio |
| paraphrased-labels | `#c1` | missed | University of Texas at Austin | ∅ | missing | verification rejected education.latest.degree |

## rules + llama3.2:3b + verify: per fixture

| Fixture | Platform | Detection | Fill accuracy | Hallucination | Latency |
|---|---|---|---|---|---|
| custom-widgets | ashby-like | 100.0% | 100.0% | 0.0% | 9.5 ms |
| greenhouse-basic | greenhouse | 100.0% | 100.0% | 0.0% | 10 ms |
| greenhouse-custom-q | greenhouse | 100.0% | 100.0% | 0.0% | 18 ms |
| lever-basic | lever | 100.0% | 100.0% | 0.0% | 7.3 ms |
| paraphrased-labels | custom | 100.0% | 82.4% | 0.0% | 30061 ms |
| workday-hard | workday-like | 100.0% | 100.0% | 0.0% | 5019 ms |
| workday-like | workday-like | 100.0% | 100.0% | 0.0% | 6.9 ms |

**Fields resolved by the model:** 8 — correct 4, wrong 1, hallucinated 0, left empty 3; wrong auto-fills: 0.

### Failures (3)

| Fixture | Selector | Outcome | Expected | Got | Status | Reason |
|---|---|---|---|---|---|---|
| paraphrased-labels | `#b2` | wrong | https://www.linkedin.com/in/jordan-rivera-example | https://jordanrivera.example.dev | review | model selected key |
| paraphrased-labels | `#c1` | missed | University of Texas at Austin | ∅ | missing | verification rejected education.latest.degree |
| paraphrased-labels | `#c3` | missed | Bachelor's degree | ∅ | review | profile value "Computer Science" not among options |

## rules + phi4-mini + verify: per fixture

| Fixture | Platform | Detection | Fill accuracy | Hallucination | Latency |
|---|---|---|---|---|---|
| custom-widgets | ashby-like | 100.0% | 100.0% | 0.0% | 10 ms |
| greenhouse-basic | greenhouse | 100.0% | 100.0% | 0.0% | 5.0 ms |
| greenhouse-custom-q | greenhouse | 100.0% | 100.0% | 0.0% | 13 ms |
| lever-basic | lever | 100.0% | 100.0% | 0.0% | 13 ms |
| paraphrased-labels | custom | 100.0% | 88.2% | 0.0% | 39685 ms |
| workday-hard | workday-like | 100.0% | 100.0% | 50.0% | 7447 ms |
| workday-like | workday-like | 100.0% | 100.0% | 0.0% | 7.4 ms |

**Fields resolved by the model:** 8 — correct 5, wrong 0, hallucinated 1, left empty 2; wrong auto-fills: 0.

### Failures (3)

| Fixture | Selector | Outcome | Expected | Got | Status | Reason |
|---|---|---|---|---|---|---|
| paraphrased-labels | `#c1` | missed | University of Texas at Austin | ∅ | missing | verification rejected education.latest.degree |
| paraphrased-labels | `#c2` | missed | Computer Science | ∅ | missing | verification rejected education.latest.major |
| workday-hard | `#workExperience-1--currentlyWorkHere` | hallucinated | ∅ | Yes | review | model selected key |
