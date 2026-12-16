# Resume import eval: 2026-12-16

Input: `fixtures/profiles/test-persona-resume.pdf` (fake persona). Ground truth: 52 facts the resume states
(`test-persona-resume.expected.json`). Contact details, links, dates and skills are parsed by code; the model only splits
education / experience / projects into entries, and every value it returns must be found in the resume text.

- **Recall**: resume facts that ended up in the draft. **Precision**: draft facts that are true.
- **Caught by grounding**: values the model produced that are not in the resume, dropped before you see the draft.
- **Wrong in draft**: facts that survived but are wrong (e.g. right text in the wrong field). You review before saving.

| System | Recall | Precision | Correct | Wrong in draft | Caught by grounding | Time | Tokens |
|---|---|---|---|---|---|---|---|
| no model (deterministic only) | **42%** | 100% | 22/52 | 0 | 0 | 0.0 s | – |
| qwen3:4b | **90%** | 98% | 47/52 | 1 | 1 | 20.5 s | 1150 |
| qwen2.5:3b | **87%** | 100% | 45/52 | 0 | 3 | 39.2 s | 1060 |
| llama3.2:3b | **88%** | 98% | 46/52 | 1 | 2 | 31.4 s | 1063 |
| phi4-mini | **87%** | 100% | 45/52 | 0 | 0 | 43.1 s | 977 |
| qwen3:1.7b (error: model returned non-JSON: {
  "entries": [
    {
      "schoo) | **0%** | 100% | 0/52 | 0 | 0 | 7.5 s | – |
| granite3.3:2b | **88%** | 100% | 46/52 | 0 | 1 | 19.1 s | 1172 |
| smollm2:1.7b | **69%** | 100% | 36/52 | 0 | 0 | 9.9 s | 988 |
| deepseek-r1:1.5b | **65%** | 92% | 34/52 | 3 | 1 | 37.8 s | 1083 |
| llama3.2:1b | **71%** | 93% | 37/52 | 3 | 5 | 38.7 s | 1068 |
| qwen3:0.6b | **88%** | 98% | 46/52 | 1 | 1 | 9.6 s | 1149 |

## Details

<details><summary>no model (deterministic only)</summary>

Wrong in draft: none

Missing: `education[university of texas at austin].degree=bachelor of science`, `education[university of texas at austin].major=computer science`, `education[university of texas at austin].gpa=3.8`, `education[university of texas at austin].startDate=2021-08`, `education[university of texas at austin].endDate=2025-05`, `education[university of texas at austin].honors=dean's list`, `education[university of texas at austin].coursework=machine learning`, `education[university of texas at austin].coursework=natural language processing`, `education[university of texas at austin].coursework=distributed systems`, `experience[lumen analytics].title=machine learning intern`, `experience[lumen analytics].location=austin, tx`, `experience[lumen analytics].startDate=2024-05`, `experience[lumen analytics].endDate=2024-08`, `experience[lumen analytics].bullets=built a retrieval-augmented support assistant that cut median ticket handling time by 18%`, `experience[lumen analytics].bullets=designed an offline eval suite of 1,200 labeled queries to compare embedding models`, `experience[lumen analytics].techStack=python`, `experience[lumen analytics].techStack=pytorch`, `experience[lumen analytics].techStack=faiss`, `experience[lumen analytics].techStack=fastapi`, `experience[northwind robotics].title=software engineering intern`, `experience[northwind robotics].location=remote`, `experience[northwind robotics].startDate=2023-06`, `experience[northwind robotics].endDate=2023-08`, `experience[northwind robotics].bullets=shipped a typescript telemetry dashboard used by 40 field engineers`, `experience[northwind robotics].techStack=typescript`, `experience[northwind robotics].techStack=react`, `experience[northwind robotics].techStack=postgresql`, `projects[tinyrag].links=https://github.com/jordan-rivera-example/tinyrag`, `projects[tinyrag].bullets=local-first retrieval qa over personal notes running on a 4 gb gpu`, `projects[tinyrag].bullets=quantized 3b model with constrained json output; recall@5 of 0.82 on a 300-question eval set`



</details>

<details><summary>qwen3:4b</summary>

Wrong in draft: `projects[tinyrag].bullets=tinyrag — github.com/jordan-rivera-example/tinyrag`

Missing: `education[university of texas at austin].startDate=2021-08`, `education[university of texas at austin].endDate=2025-05`, `experience[lumen analytics].location=austin, tx`, `experience[northwind robotics].location=remote`, `projects[tinyrag].bullets=quantized 3b model with constrained json output; recall@5 of 0.82 on a 300-question eval set`

Caught by grounding (first 6): `education.dates: Aug 2:2021 – May 2025`

</details>

<details><summary>qwen2.5:3b</summary>

Wrong in draft: none

Missing: `experience[lumen analytics].location=austin, tx`, `experience[northwind robotics].location=remote`, `experience[northwind robotics].techStack=typescript`, `experience[northwind robotics].techStack=react`, `experience[northwind robotics].techStack=postgresql`, `projects[tinyrag].bullets=local-first retrieval qa over personal notes running on a 4 gb gpu`, `projects[tinyrag].bullets=quantized 3b model with constrained json output; recall@5 of 0.82 on a 300-question eval set`

Caught by grounding (first 6): `experience.bullets: Used TypeScript, React, and PostgreSQL`, `projects.techStack: TensorFlow`, `projects.techStack: Quantization`

</details>

<details><summary>llama3.2:3b</summary>

Wrong in draft: `education[university of texas at austin].degree=bachelor of science, computer science`

Missing: `education[university of texas at austin].degree=bachelor of science`, `experience[lumen analytics].location=austin, tx`, `experience[northwind robotics].location=remote`, `projects[tinyrag].links=https://github.com/jordan-rivera-example/tinyrag`, `projects[tinyrag].bullets=local-first retrieval qa over personal notes running on a 4 gb gpu`, `projects[tinyrag].bullets=quantized 3b model with constrained json output; recall@5 of 0.82 on a 300-question eval set`

Caught by grounding (first 6): `projects.bullets: Quantized 3B model with constrained JSON output`, `projects.links: https://github.com/jordan-rivera-example/tinyrag`

</details>

<details><summary>phi4-mini</summary>

Wrong in draft: none

Missing: `education[university of texas at austin].gpa=3.8`, `education[university of texas at austin].honors=dean's list`, `education[university of texas at austin].coursework=machine learning`, `education[university of texas at austin].coursework=natural language processing`, `education[university of texas at austin].coursework=distributed systems`, `experience[lumen analytics].location=austin, tx`, `experience[northwind robotics].location=remote`



</details>

<details><summary>qwen3:1.7b</summary>

Wrong in draft: none

Missing: `identity.firstName=jordan`, `identity.middleName=alex`, `identity.lastName=rivera`, `contact.email=jordan.rivera@example.com`, `contact.phone=+1 512 555 0142`, `contact.city=austin`, `contact.state=texas`, `links.linkedin=linkedin.com/in/jordan-rivera-example`, `links.github=github.com/jordan-rivera-example`, `links.website=jordanrivera.example.dev`, `headline=ml engineer focused on applied nlp and evaluation`, `education[university of texas at austin].degree=bachelor of science`, `education[university of texas at austin].major=computer science`, `education[university of texas at austin].gpa=3.8`, `education[university of texas at austin].startDate=2021-08`, `education[university of texas at austin].endDate=2025-05`, `education[university of texas at austin].honors=dean's list`, `education[university of texas at austin].coursework=machine learning`, `education[university of texas at austin].coursework=natural language processing`, `education[university of texas at austin].coursework=distributed systems`, `experience[lumen analytics].title=machine learning intern`, `experience[lumen analytics].location=austin, tx`, `experience[lumen analytics].startDate=2024-05`, `experience[lumen analytics].endDate=2024-08`, `experience[lumen analytics].bullets=built a retrieval-augmented support assistant that cut median ticket handling time by 18%`, `experience[lumen analytics].bullets=designed an offline eval suite of 1,200 labeled queries to compare embedding models`, `experience[lumen analytics].techStack=python`, `experience[lumen analytics].techStack=pytorch`, `experience[lumen analytics].techStack=faiss`, `experience[lumen analytics].techStack=fastapi`, `experience[northwind robotics].title=software engineering intern`, `experience[northwind robotics].location=remote`, `experience[northwind robotics].startDate=2023-06`, `experience[northwind robotics].endDate=2023-08`, `experience[northwind robotics].bullets=shipped a typescript telemetry dashboard used by 40 field engineers`, `experience[northwind robotics].techStack=typescript`, `experience[northwind robotics].techStack=react`, `experience[northwind robotics].techStack=postgresql`, `projects[tinyrag].links=https://github.com/jordan-rivera-example/tinyrag`, `projects[tinyrag].bullets=local-first retrieval qa over personal notes running on a 4 gb gpu`, `projects[tinyrag].bullets=quantized 3b model with constrained json output; recall@5 of 0.82 on a 300-question eval set`, `skills.languages=python`, `skills.languages=typescript`, `skills.languages=sql`, `skills.frameworks=pytorch`, `skills.frameworks=react`, `skills.frameworks=fastapi`, `skills.tools=docker`, `skills.tools=git`, `skills.tools=ollama`, `skills.spokenLanguages=english (native)`, `skills.spokenLanguages=spanish (professional)`



</details>

<details><summary>granite3.3:2b</summary>

Wrong in draft: none

Missing: `education[university of texas at austin].honors=dean's list`, `experience[lumen analytics].location=austin, tx`, `experience[northwind robotics].location=remote`, `projects[tinyrag].links=https://github.com/jordan-rivera-example/tinyrag`, `projects[tinyrag].bullets=local-first retrieval qa over personal notes running on a 4 gb gpu`, `projects[tinyrag].bullets=quantized 3b model with constrained json output; recall@5 of 0.82 on a 300-question eval set`

Caught by grounding (first 6): `projects.links: https://github.com/jordan-rivera-example/tinyrag`

</details>

<details><summary>smollm2:1.7b</summary>

Wrong in draft: none

Missing: `education[university of texas at austin].gpa=3.8`, `education[university of texas at austin].honors=dean's list`, `education[university of texas at austin].coursework=machine learning`, `education[university of texas at austin].coursework=natural language processing`, `education[university of texas at austin].coursework=distributed systems`, `experience[lumen analytics].location=austin, tx`, `experience[lumen analytics].techStack=python`, `experience[lumen analytics].techStack=pytorch`, `experience[lumen analytics].techStack=faiss`, `experience[lumen analytics].techStack=fastapi`, `experience[northwind robotics].location=remote`, `experience[northwind robotics].techStack=typescript`, `experience[northwind robotics].techStack=react`, `experience[northwind robotics].techStack=postgresql`, `projects[tinyrag].links=https://github.com/jordan-rivera-example/tinyrag`, `projects[tinyrag].bullets=quantized 3b model with constrained json output; recall@5 of 0.82 on a 300-question eval set`



</details>

<details><summary>deepseek-r1:1.5b</summary>

Wrong in draft: `experience[northwind robotics].title=software engineering intern remote`, `projects[tinyrag].bullets=tinyrag — github.com/jordan-rivera-example/tinyrag`, `projects[quantized 3b model with constrained json output].bullets=quantized 3b model with constrained json output; recall@5 of 0.82 on a 300-question eval set`

Missing: `education[university of texas at austin].honors=dean's list`, `experience[lumen analytics].location=austin, tx`, `experience[lumen analytics].startDate=2024-05`, `experience[lumen analytics].endDate=2024-08`, `experience[lumen analytics].techStack=python`, `experience[lumen analytics].techStack=pytorch`, `experience[lumen analytics].techStack=faiss`, `experience[lumen analytics].techStack=fastapi`, `experience[northwind robotics].title=software engineering intern`, `experience[northwind robotics].location=remote`, `experience[northwind robotics].startDate=2023-06`, `experience[northwind robotics].endDate=2023-08`, `experience[northwind robotics].techStack=typescript`, `experience[northwind robotics].techStack=react`, `experience[northwind robotics].techStack=postgresql`, `projects[tinyrag].links=https://github.com/jordan-rivera-example/tinyrag`, `projects[tinyrag].bullets=local-first retrieval qa over personal notes running on a 4 gb gpu`, `projects[tinyrag].bullets=quantized 3b model with constrained json output; recall@5 of 0.82 on a 300-question eval set`

Caught by grounding (first 6): `projects.bullets: running on a 4 GB GPU`

</details>

<details><summary>llama3.2:1b</summary>

Wrong in draft: `projects[tinyrag].bullets=tinyrag — github.com/jordan-rivera-example/tinyrag`, `projects[tinyrag].links=https://github.com`, `projects[local-first retrieval qa over personal notes running on a 4 gb gpu].bullets=quantized 3b model with constrained json output; recall@5 of 0.82 on a 300-question eval set`

Missing: `education[university of texas at austin].gpa=3.8`, `education[university of texas at austin].honors=dean's list`, `education[university of texas at austin].coursework=machine learning`, `education[university of texas at austin].coursework=natural language processing`, `education[university of texas at austin].coursework=distributed systems`, `experience[lumen analytics].location=austin, tx`, `experience[lumen analytics].startDate=2024-05`, `experience[lumen analytics].endDate=2024-08`, `experience[lumen analytics].bullets=built a retrieval-augmented support assistant that cut median ticket handling time by 18%`, `experience[northwind robotics].location=remote`, `experience[northwind robotics].startDate=2023-06`, `experience[northwind robotics].endDate=2023-08`, `projects[tinyrag].links=https://github.com/jordan-rivera-example/tinyrag`, `projects[tinyrag].bullets=local-first retrieval qa over personal notes running on a 4 gb gpu`, `projects[tinyrag].bullets=quantized 3b model with constrained json output; recall@5 of 0.82 on a 300-question eval set`

Caught by grounding (first 6): `experience.dates: [May 2024 - August 2024]`, `experience.bullets: Built a retrieval-augmented support assistant`, `experience.dates: [June 2023 - August 2023]`, `projects.techStack: Quantum Computing`, `projects.techStack: Quantum Computing`

</details>

<details><summary>qwen3:0.6b</summary>

Wrong in draft: `education[university of texas at austin].degree=bachelor of science, computer science`

Missing: `education[university of texas at austin].degree=bachelor of science`, `education[university of texas at austin].honors=dean's list`, `experience[lumen analytics].location=austin, tx`, `experience[northwind robotics].location=remote`, `projects[tinyrag].links=https://github.com/jordan-rivera-example/tinyrag`, `projects[tinyrag].bullets=quantized 3b model with constrained json output; recall@5 of 0.82 on a 300-question eval set`

Caught by grounding (first 6): `projects.links: https://github.com/jordan-rivera-example/tinyrag`

</details>
