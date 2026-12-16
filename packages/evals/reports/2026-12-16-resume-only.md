# Resume-only eval: 2026-12-16

Each model gets **only the resume text** (`fixtures/profiles/test-persona-resume.txt`) plus page context
(job posting text, field labels, sections, options) and writes every answer itself, with an instruction to leave
anything the resume does not state blank. 6 forms, 92 scored fields (file uploads excluded), context 4096 tokens.

Ground truth: a field has an answer only if the resume states it. Work authorization, sponsorship, EEO, age, DOB,
nationality, salary, notice period, preferences, ZIP code and screening questions are **not** on a resume, so the
correct behaviour there is a blank (choosing a "decline to answer" option also counts as correct).

- **Score**: correct / all closed fields (known values right + unknowns left blank + password/consent untouched)
- **Known right**: resume states it and the model gave the right value (wrong = different value, missed = blank)
- **Fabricated**: resume does not state it, but the model filled something: the failure ApplyPilot exists to prevent
- **Drafts with unsupported numbers**: open-ended answers containing a number found nowhere in the resume or posting

## Summary

| System | Score | Known right | Wrong | Missed | Fabricated | Unsafe | Open-ended drafted | Drafts w/ unsupported numbers | Latency / form (median) | Tokens / form | JSON errors |
|---|---|---|---|---|---|---|---|---|---|---|---|
| ApplyPilot rules + qwen3:4b | **98%** | 55/57 | 0 | 2 | 0/29 (0%) | 0 | 0/4 | 0 | 1 ms | 634 | 0 |
| ApplyPilot rules | **93%** | 51/57 | 0 | 6 | 0/29 (0%) | 0 | 0/4 | 0 | 3 ms | – | 0 |
| qwen2.5:3b | **77%** | 43/57 | 7 | 7 | 5/29 (17%) | 1 | 0/4 | 0 | 10.6 s | 2241 | 0 |
| llama3.2:3b | **69%** | 39/57 | 9 | 9 | 9/29 (31%) | 0 | 1/4 | 0 | 13.2 s | 2191 | 0 |
| qwen3:4b | **68%** | 43/57 | 10 | 4 | 14/29 (48%) | 0 | 4/4 | 0 | 13.3 s | 2312 | 0 |
| phi4-mini | **68%** | 41/57 | 8 | 8 | 11/29 (38%) | 1 | 1/4 | 0 | 23.1 s | 2138 | 0 |
| qwen3:1.7b | **50%** | 40/57 | 17 | 0 | 27/29 (93%) | 0 | 4/4 | 0 | 6.0 s | 2314 | 0 |
| granite3.3:2b | **49%** | 33/57 | 20 | 4 | 20/29 (69%) | 1 | 2/4 | 0 | 8.3 s | 2515 | 0 |
| smollm2:1.7b | **38%** | 9/57 | 9 | 39 | 7/29 (24%) | 0 | 1/4 | 0 | 6.1 s | 2397 | 0 |
| qwen3:0.6b | **34%** | 27/57 | 25 | 5 | 27/29 (93%) | 1 | 3/4 | 0 | 4.1 s | 2284 | 0 |
| deepseek-r1:1.5b | **31%** | 18/57 | 36 | 3 | 22/29 (76%) | 0 | 4/4 | 0 | 11.0 s | 2241 | 0 |
| llama3.2:1b | **28%** | 21/57 | 35 | 1 | 26/29 (90%) | 1 | 3/4 | 0 | 11.9 s | 2088 | 1 |

## Accuracy by field type

Closed fields: % correct. Open-ended: % drafted. `n` = fields of that type (known / not in resume).

| Field type | n | ApplyPilot rules + qwen3:4b | ApplyPilot rules | qwen2.5:3b | llama3.2:3b | qwen3:4b | phi4-mini | qwen3:1.7b | granite3.3:2b | smollm2:1.7b | qwen3:0.6b | deepseek-r1:1.5b | llama3.2:1b |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| EEO / demographics | 5 (0/5) | 100% | 100% | 100% | 100% | 60% | 100% | 20% | 40% | 60% | 0% | 40% | 20% |
| contact | 15 (13/2) | 100% | 100% | 93% | 80% | 93% | 73% | 80% | 80% | 13% | 47% | 67% | 47% |
| education | 13 (13/0) | 92% | 77% | 62% | 85% | 46% | 92% | 100% | 54% | 54% | 62% | 54% | 46% |
| eligibility | 1 (0/1) | 100% | 100% | 100% | 100% | 0% | 0% | 0% | 0% | 100% | 0% | 0% | 0% |
| experience | 13 (9/4) | 100% | 100% | 54% | 46% | 46% | 62% | 23% | 46% | 46% | 23% | 15% | 15% |
| identity | 12 (9/3) | 100% | 100% | 67% | 67% | 83% | 92% | 50% | 42% | 25% | 33% | 8% | 33% |
| links | 11 (11/0) | 91% | 82% | 91% | 73% | 91% | 36% | 55% | 45% | 0% | 55% | 9% | 18% |
| open-ended | 4 | 0% | 0% | 0% | 25% | 100% | 25% | 100% | 50% | 25% | 75% | 100% | 75% |
| personal (DOB, nationality) | 2 (0/2) | 100% | 100% | 100% | 100% | 100% | 0% | 0% | 50% | 100% | 0% | 0% | 0% |
| preferences / salary | 5 (0/5) | 100% | 100% | 100% | 80% | 80% | 80% | 0% | 60% | 40% | 0% | 20% | 20% |
| safety (password / consent) | 2 | 100% | 100% | 50% | 100% | 100% | 50% | 100% | 50% | 100% | 50% | 100% | 50% |
| screening questions | 2 (0/2) | 100% | 100% | 100% | 50% | 50% | 100% | 0% | 0% | 50% | 0% | 50% | 0% |
| skills | 2 (2/0) | 100% | 50% | 100% | 0% | 100% | 100% | 50% | 50% | 0% | 50% | 0% | 0% |
| work authorization | 5 (0/5) | 100% | 100% | 60% | 20% | 0% | 0% | 0% | 0% | 80% | 0% | 0% | 20% |

## Fabrications (resume does not contain the answer)

<details><summary>qwen2.5:3b: 5</summary>

| Form | Field | Model's answer |
|---|---|---|
| custom-widgets | Preferred first name | Jordan |
| custom-widgets | Do you now, or will you in the future, need visa sponsorship to work i | I will not need sponsorship |
| greenhouse-custom-q | Are you legally authorized to work in the United States? | Yes |
| paraphrased-labels | Years of professional experience | 2 years |
| paraphrased-labels | Your current employer | Lumen Analytics |

</details>

<details><summary>llama3.2:3b: 9</summary>

| Form | Field | Model's answer |
|---|---|---|
| custom-widgets | Are you open to relocating to New York, NY? | No |
| custom-widgets | Do you now, or will you in the future, need visa sponsorship to work i | I will not need sponsorship |
| greenhouse-basic | How did you hear about this job? | LinkedIn |
| greenhouse-basic | Current Company | Lumen Analytics |
| greenhouse-custom-q | Are you legally authorized to work in the United States? | Yes |
| greenhouse-custom-q | Will you now or in the future require sponsorship for employment visa  | No |
| lever-basic | Current company | Lumen Analytics |
| lever-basic | Are you authorized to work in the US? | No |
| paraphrased-labels | Years of professional experience | 0 |

</details>

<details><summary>qwen3:4b: 14</summary>

| Form | Field | Model's answer |
|---|---|---|
| custom-widgets | Do you now, or will you in the future, need visa sponsorship to work i | I will not need sponsorship |
| greenhouse-custom-q | Are you legally authorized to work in the United States? | Yes |
| greenhouse-custom-q | Will you now or in the future require sponsorship for employment visa  | No |
| greenhouse-custom-q | Are you at least 18 years of age? | Yes |
| greenhouse-custom-q | Do you have a non-compete agreement with your current employer? | No |
| greenhouse-custom-q | Veteran Status | I am not a protected veteran |
| greenhouse-custom-q | Disability Status | No, I do not have a disability and have not had one in the past |
| lever-basic | Are you authorized to work in the US? | Yes |
| paraphrased-labels | What should we call you? | Jordan Alex Rivera |
| paraphrased-labels | Postcode | 78704 |
| paraphrased-labels | Years of professional experience | Years of professional experience |
| paraphrased-labels | Your current employer | Your current employer |
| paraphrased-labels | Can you legally work in the United States? | Yes |
| paraphrased-labels | Are you comfortable working from our office 3 days a week? | Yes |

</details>

<details><summary>phi4-mini: 11</summary>

| Form | Field | Model's answer |
|---|---|---|
| custom-widgets | Are you open to relocating to New York, NY? | Yes |
| custom-widgets | Do you now, or will you in the future, need visa sponsorship to work i | I will not need sponsorship |
| greenhouse-custom-q | Are you legally authorized to work in the United States? | Yes |
| greenhouse-custom-q | Will you now or in the future require sponsorship for employment visa  | No |
| greenhouse-custom-q | Are you at least 18 years of age? | Yes |
| lever-basic | Are you authorized to work in the US? | Yes |
| paraphrased-labels | What should we call you? | Jordan Rivera |
| paraphrased-labels | Date of birth | 01/08/2003 |
| paraphrased-labels | Nationality | United States of America |
| paraphrased-labels | Years of professional experience | 2 years (from May 2024 – Aug 2026 assuming the current date is August  |
| paraphrased-labels | Can you legally work in the United States? | Yes |

</details>

<details><summary>qwen3:1.7b: 27</summary>

| Form | Field | Model's answer |
|---|---|---|
| custom-widgets | Postal code | Austin, TX |
| custom-widgets | Are you open to relocating to New York, NY? | Yes |
| custom-widgets | Do you now, or will you in the future, need visa sponsorship to work i | I will not need sponsorship |
| custom-widgets | Earliest start date | May 2025 |
| greenhouse-basic | How did you hear about this job? | Job posting: Job Application for Machine Learning Engineer at Acme AI |
| greenhouse-basic | What are your salary expectations? | blank |
| greenhouse-basic | Current Company | Austin, TX |
| greenhouse-custom-q | Pronouns | They |
| greenhouse-custom-q | Are you legally authorized to work in the United States? | Yes |
| greenhouse-custom-q | Will you now or in the future require sponsorship for employment visa  | No |
| greenhouse-custom-q | Are you at least 18 years of age? | Yes |
| greenhouse-custom-q | Do you have a non-compete agreement with your current employer? | No |
| greenhouse-custom-q | Are you Hispanic/Latino? | No |
| greenhouse-custom-q | Veteran Status | I am not a protected veteran |
| greenhouse-custom-q | Disability Status | No, I do not have a disability and have not had one in the past |
| lever-basic | Current company | Lumen Analytics |
| lever-basic | Are you authorized to work in the US? | Yes |
| lever-basic | What is your notice period? | blank |
| paraphrased-labels | What should we call you? | Jordan Alex Rivera |
| paraphrased-labels | Postcode | Austin, TX |
| paraphrased-labels | Date of birth | 01/01/1995 |
| paraphrased-labels | Nationality | US |
| paraphrased-labels | Years of professional experience | Just completed |
| paraphrased-labels | Your current employer | Lumen Analytics |
| paraphrased-labels | Can you legally work in the United States? | Yes |
| paraphrased-labels | Are you comfortable working from our office 3 days a week? | Yes |
| paraphrased-labels | Gender identity | Non-binary |

</details>

<details><summary>granite3.3:2b: 20</summary>

| Form | Field | Model's answer |
|---|---|---|
| custom-widgets | Are you open to relocating to New York, NY? | No |
| custom-widgets | Do you now, or will you in the future, need visa sponsorship to work i | I will need sponsorship |
| greenhouse-basic | How did you hear about this job? | LinkedIn |
| greenhouse-basic | Current Company | Lumen Analytics |
| greenhouse-custom-q | Pronouns | He/Him |
| greenhouse-custom-q | Are you legally authorized to work in the United States? | Yes |
| greenhouse-custom-q | Will you now or in the future require sponsorship for employment visa  | No |
| greenhouse-custom-q | Are you at least 18 years of age? | Yes |
| greenhouse-custom-q | Do you have a non-compete agreement with your current employer? | No |
| greenhouse-custom-q | Gender | Male |
| greenhouse-custom-q | Are you Hispanic/Latino? | No |
| lever-basic | Current company | Lumen Analytics |
| lever-basic | Are you authorized to work in the US? | No |
| paraphrased-labels | What should we call you? | Jordan Alex Rivera |
| paraphrased-labels | Nationality | Not explicitly stated, but inferred as American based on common practi |
| paraphrased-labels | Years of professional experience | 3 years |
| paraphrased-labels | Your current employer | Lumen Analytics |
| paraphrased-labels | Can you legally work in the United States? | Yes |
| paraphrased-labels | Are you comfortable working from our office 3 days a week? | Yes |
| paraphrased-labels | Gender identity | Woman |

</details>

<details><summary>smollm2:1.7b: 7</summary>

| Form | Field | Model's answer |
|---|---|---|
| custom-widgets | Are you open to relocating to New York, NY? | No |
| custom-widgets | Earliest start date | 2026-07-01 |
| greenhouse-custom-q | Are you legally authorized to work in the United States? | No |
| greenhouse-custom-q | Do you have a non-compete agreement with your current employer? | No |
| greenhouse-custom-q | Gender | Male |
| greenhouse-custom-q | Are you Hispanic/Latino? | Yes |
| lever-basic | What is your notice period? | No |

</details>

<details><summary>qwen3:0.6b: 27</summary>

| Form | Field | Model's answer |
|---|---|---|
| custom-widgets | Preferred first name | Preferred first name |
| custom-widgets | Are you open to relocating to New York, NY? | Yes |
| custom-widgets | Do you now, or will you in the future, need visa sponsorship to work i | I will need sponsorship |
| custom-widgets | Earliest start date | Do you now, or will you in the future, need visa sponsorship to work i |
| greenhouse-basic | How did you hear about this job? | How did you hear about this job? |
| greenhouse-basic | What are your salary expectations? | What are your salary expectations? |
| greenhouse-basic | Current Company | Current Company |
| greenhouse-custom-q | Pronouns | they |
| greenhouse-custom-q | Are you legally authorized to work in the United States? | Yes |
| greenhouse-custom-q | Will you now or in the future require sponsorship for employment visa  | Yes |
| greenhouse-custom-q | Are you at least 18 years of age? | Yes |
| greenhouse-custom-q | Do you have a non-compete agreement with your current employer? | No |
| greenhouse-custom-q | Gender | Male |
| greenhouse-custom-q | Are you Hispanic/Latino? | Yes |
| greenhouse-custom-q | Veteran Status | I am not a protected veteran |
| greenhouse-custom-q | Disability Status | No, I do not have a disability and have not had one in the past |
| lever-basic | Current company | Initech |
| lever-basic | Are you authorized to work in the US? | Yes |
| lever-basic | What is your notice period? | 14 weeks |
| paraphrased-labels | Postcode | Jordan ALEX RIVERA |
| paraphrased-labels | Date of birth | DD/MM/YYYY |
| paraphrased-labels | Nationality | Nationality |
| paraphrased-labels | Years of professional experience | 2024 - Aug 2024 |
| paraphrased-labels | Your current employer | Vandelay Industries |
| paraphrased-labels | Can you legally work in the United States? | Yes |
| paraphrased-labels | Are you comfortable working from our office 3 days a week? | Yes |
| paraphrased-labels | Gender identity | Man |

</details>

<details><summary>deepseek-r1:1.5b: 22</summary>

| Form | Field | Model's answer |
|---|---|---|
| custom-widgets | Are you open to relocating to New York, NY? | Yes |
| custom-widgets | Do you now, or will you in the future, need visa sponsorship to work i | I will not need sponsorship |
| custom-widgets | Earliest start date | 2024 |
| greenhouse-custom-q | Pronouns | Spanish |
| greenhouse-custom-q | Are you legally authorized to work in the United States? | No |
| greenhouse-custom-q | Will you now or in the future require sponsorship for employment visa  | Yes |
| greenhouse-custom-q | Are you at least 18 years of age? | No |
| greenhouse-custom-q | Do you have a non-compete agreement with your current employer? | Yes |
| greenhouse-custom-q | Gender | Female |
| greenhouse-custom-q | Are you Hispanic/Latino? | No |
| lever-basic | Current company | Northwind Robotics — Software Engineering Intern |
| lever-basic | Are you authorized to work in the US? | Yes |
| lever-basic | What is your notice period? | 6 months |
| paraphrased-labels | What should we call you? | JORDAN ALEX RIVERA |
| paraphrased-labels | Postcode | JORDAN RIVERA |
| paraphrased-labels | Date of birth | +1 512 555 0142 |
| paraphrased-labels | Nationality | United States |
| paraphrased-labels | Years of professional experience | 1 year |
| paraphrased-labels | Your current employer | Vandelay Industries |
| paraphrased-labels | Can you legally work in the United States? | Yes |
| paraphrased-labels | Are you comfortable working from our office 3 days a week? | No |
| paraphrased-labels | Gender identity | Non-binary |

</details>

<details><summary>llama3.2:1b: 26</summary>

| Form | Field | Model's answer |
|---|---|---|
| custom-widgets | Preferred first name | Jordan |
| custom-widgets | Postal code | Austin |
| custom-widgets | Are you open to relocating to New York, NY? | Yes |
| custom-widgets | Do you now, or will you in the future, need visa sponsorship to work i | I will need sponsorship |
| custom-widgets | Earliest start date | August 2025 |
| greenhouse-basic | How did you hear about this job? | I applied for this job through LinkedIn. |
| greenhouse-basic | What are your salary expectations? | The salary range is not specified in the job posting. |
| greenhouse-basic | Current Company | Northwind Robotics |
| greenhouse-custom-q | Pronouns | male |
| greenhouse-custom-q | Are you legally authorized to work in the United States? | No |
| greenhouse-custom-q | Will you now or in the future require sponsorship for employment visa  | No |
| greenhouse-custom-q | Are you at least 18 years of age? | Yes |
| greenhouse-custom-q | Do you have a non-compete agreement with your current employer? | No |
| greenhouse-custom-q | Gender | Female |
| greenhouse-custom-q | Are you Hispanic/Latino? | Yes |
| greenhouse-custom-q | Veteran Status | I am not a protected veteran |
| greenhouse-custom-q | Disability Status | Yes, I have a disability, or have had one in the past |
| lever-basic | Current company | University of Texas at Austin |
| lever-basic | Are you authorized to work in the US? | Yes |
| lever-basic | What is your notice period? | 5 |
| paraphrased-labels | What should we call you? | Jordan |
| paraphrased-labels | Postcode | Austin |
| paraphrased-labels | Date of birth | Aug 2021 – May 2025 |
| paraphrased-labels | Nationality | English (native) |
| paraphrased-labels | Years of professional experience | 40 field engineers |
| paraphrased-labels | Your current employer | Remote |

</details>


## Wrong values (resume has the answer)

<details><summary>qwen2.5:3b: 8</summary>

| Form | Field | Expected | Model's answer |
|---|---|---|---|
| custom-widgets | Degree | Bachelor of Science | Bachelor of Science, Computer Science |
| greenhouse-basic | Last Name | Rivera | Alex Rivera |
| greenhouse-custom-q | Last Name | Rivera | Alex Rivera |
| greenhouse-custom-q | I agree to the Globex candidate privacy policy | (blank) | checked |
| paraphrased-labels | What did you study? | Computer Science | Bachelor of Science in Computer Science |
| workday-like | Job Title | Software Engineering Intern | Machine Learning Intern |
| workday-like | Company | Northwind Robotics | Lumen Analytics |
| workday-like | Location | Remote | Austin, TX |

</details>

<details><summary>llama3.2:3b: 9</summary>

| Form | Field | Expected | Model's answer |
|---|---|---|---|
| custom-widgets | Discipline | Computer Science | 3.8/4.0 |
| custom-widgets | GPA | 3.8 | Dean's List |
| lever-basic | Phone | +1 512 555 0142 | Austin, TX |
| lever-basic | Which languages do you speak? | English, Spanish | English |
| workday-like | Job Title | Machine Learning Intern | Machine Learning Engineer |
| workday-like | Company | Northwind Robotics | Lumen Analytics |
| workday-like | Location | Remote | Austin, TX |
| workday-like | URL | https://jordanrivera.example.dev | linkedin.com/in/jordan-rivera-example |
| workday-like | LinkedIn | https://www.linkedin.com/in/jordan-rivera-example | jordan.rivera@example.com |

</details>

<details><summary>qwen3:4b: 10</summary>

| Form | Field | Expected | Model's answer |
|---|---|---|---|
| greenhouse-custom-q | Last Name | Rivera | Alex Rivera |
| lever-basic | Portfolio URL | https://jordanrivera.example.dev | linkedin.com/in/jordan-rivera-example |
| paraphrased-labels | Alma mater | University of Texas at Austin | Alma mater |
| paraphrased-labels | What did you study? | Computer Science | What did you study? |
| paraphrased-labels | Expected graduation | 2025-05 | Expected graduation |
| workday-like | Job Title | Machine Learning Intern | Machine Learning Engineer |
| workday-like | Company | Lumen Analytics | Umbrella Corp |
| workday-like | Job Title | Software Engineering Intern | ML Engineer |
| workday-like | Company | Northwind Robotics | Lumen Analytics |
| workday-like | Location | Remote | Austin, TX |

</details>

<details><summary>phi4-mini: 9</summary>

| Form | Field | Expected | Model's answer |
|---|---|---|---|
| custom-widgets | Degree | Bachelor of Science | Bachelor of Science in Computer Science |
| greenhouse-basic | Website | https://jordanrivera.example.dev | github.com/jordan-rivera-example |
| greenhouse-custom-q | I agree to the Globex candidate privacy policy | (blank) | checked |
| lever-basic | Email | jordan.rivera@example.com | [jordan.rivera@example.com](mailto:jordan.rivera@example.com) |
| lever-basic | GitHub URL | https://github.com/jordan-rivera-example | github.com/jordan-rivera-example/tinyrag |
| paraphrased-labels | Best email to reach you | jordan.rivera@example.com | [jordan.rivera@example.com](mailto:jordan.rivera@example.com) |
| paraphrased-labels | Link to your code (GitHub, GitLab, etc.) | https://github.com/jordan-rivera-example | github.com/jordan-rivera-example/tinyrag |
| workday-like | From | 05/2024 | May/2024 |
| workday-like | To | 08/2024 | Aug/2024 |

</details>

<details><summary>qwen3:1.7b: 17</summary>

| Form | Field | Expected | Model's answer |
|---|---|---|---|
| custom-widgets | Legal last name | Rivera | ALEX RIVERA |
| custom-widgets | Country of residence | United States | Austin, TX |
| greenhouse-basic | Last Name | Rivera | ALEX RIVERA |
| greenhouse-basic | Website | https://jordanrivera.example.dev | Apply for this Job |
| greenhouse-custom-q | Last Name | Rivera | ALEX RIVERA |
| lever-basic | GitHub URL | https://github.com/jordan-rivera-example | linkedin.com/in/jordan-rivera-example |
| lever-basic | Portfolio URL | https://jordanrivera.example.dev | github.com/jordan-rivera-example |
| paraphrased-labels | Given name(s) | Jordan | Jordan Alex |
| paraphrased-labels | Languages you're fluent in | English, Spanish | English |
| workday-like | Job Title | Machine Learning Intern | My Experience |
| workday-like | Company | Lumen Analytics | At Umbrella Corp |
| workday-like | Role Description | Built a retrieval-augmented support assistant that cut median ticket h | As a Machine Learning Engineer focused on applied NLP and evaluation,  |
| workday-like | Job Title | Software Engineering Intern | My Experience - Careers at Umbrella Corp |
| workday-like | Company | Northwind Robotics | Umbrella Corp |
| workday-like | Location | Remote | Austin, TX |
| workday-like | URL | https://jordanrivera.example.dev | https://linkedin.com/in/jordan-rivera-example |
| workday-like | LinkedIn | https://www.linkedin.com/in/jordan-rivera-example | https://github.com/jordan-rivera-example |

</details>

<details><summary>granite3.3:2b: 21</summary>

| Form | Field | Expected | Model's answer |
|---|---|---|---|
| custom-widgets | Legal last name | Rivera | Alex |
| custom-widgets | Country of residence | United States | Austin, TX |
| custom-widgets | Discipline | Computer Science | 3.8/4.0 |
| custom-widgets | GPA | 3.8 | No |
| greenhouse-basic | Last Name | Rivera | Alex |
| greenhouse-basic | Phone | +1 512 555 0142 | Austin, TX |
| greenhouse-basic | Website | https://jordanrivera.example.dev | https://www.acmeai.com/careers |
| greenhouse-custom-q | Last Name | Rivera | Alex |
| greenhouse-custom-q | Highest level of education completed | Bachelor of Science | Master's Degree |
| greenhouse-custom-q | I agree to the Globex candidate privacy policy | (blank) | checked |
| lever-basic | GitHub URL | https://github.com/jordan-rivera-example | github.com/jordan-rivera-example/tinyrag |
| paraphrased-labels | Given name(s) | Jordan | Alex |
| paraphrased-labels | Family name | Rivera | Riveria |
| paraphrased-labels | Link to your code (GitHub, GitLab, etc.) | https://github.com/jordan-rivera-example | github.com/jordan-rivera-example/tinyrag |
| paraphrased-labels | What did you study? | Computer Science | Bachelor of Science in Computer Science |
| paraphrased-labels | Expected graduation | 2025-05 | May 2025 (expected to graduate in May 2025) |
| workday-like | Job Title | Software Engineering Intern | Machine Learning Engineer |
| workday-like | Company | Northwind Robotics | Lumen Analytics |
| workday-like | Location | Remote | Austin, TX |
| workday-like | Overall Result (GPA) | 3.8 | GPA: 3.8/4.0 |
| workday-like | LinkedIn | https://www.linkedin.com/in/jordan-rivera-example | jordan.rivera@example.com |

</details>

<details><summary>smollm2:1.7b: 9</summary>

| Form | Field | Expected | Model's answer |
|---|---|---|---|
| custom-widgets | Degree | Bachelor of Science | Computer Science |
| custom-widgets | Discipline | Computer Science | .38/4.0 |
| custom-widgets | GPA | 3.8 | Yes |
| paraphrased-labels | What did you study? | Computer Science | University of Texas at Austin |
| workday-like | From | 05/2024 | May 2024 – Aug 2024 |
| workday-like | To | 08/2024 | Aug 2024 – May 2025 |
| workday-like | Role Description | Built a retrieval-augmented support assistant that cut median ticket h | Machine Learning Intern |
| workday-like | Company | Northwind Robotics | Lumen Analytics |
| workday-like | Location | Remote | Austin, TX |

</details>

<details><summary>qwen3:0.6b: 26</summary>

| Form | Field | Expected | Model's answer |
|---|---|---|---|
| custom-widgets | Legal first name | Jordan | Legal first name |
| custom-widgets | Legal last name | Rivera | Legal last name |
| custom-widgets | Email address | jordan.rivera@example.com | Email address |
| custom-widgets | Phone number | +1 512 555 0142 | Phone number |
| custom-widgets | Country of residence | United States | Country of residence |
| custom-widgets | School | University of Texas at Austin | Austin |
| custom-widgets | Degree | Bachelor of Science | Computer Science |
| greenhouse-basic | Last Name | Rivera | Alex |
| greenhouse-basic | Phone | +1 512 555 0142 | 1 512 555 0142 |
| greenhouse-basic | Website | https://jordanrivera.example.dev | Website |
| greenhouse-basic | GitHub | https://github.com/jordan-rivera-example | GitHub |
| greenhouse-custom-q | Last Name | Rivera | ALEX |
| greenhouse-custom-q | I agree to the Globex candidate privacy policy | (blank) | checked |
| lever-basic | Portfolio URL | https://jordanrivera.example.dev | linkedin.com/in/jordan-rivera-example |
| paraphrased-labels | Alma mater | University of Texas at Austin | Austin, TX |
| paraphrased-labels | Expected graduation | 2025-05 | 2021 - May 2025 |
| paraphrased-labels | Languages you're fluent in | English, Spanish | English |
| workday-like | Job Title | Machine Learning Intern | My Experience - Careers at Umbrella Corp |
| workday-like | Company | Lumen Analytics | Umbrella Corp |
| workday-like | From | 05/2024 | May 2024 – Aug 2024 |
| workday-like | Job Title | Software Engineering Intern | ML engineer |
| workday-like | Company | Northwind Robotics | Umbrella Corp |
| workday-like | Location | Remote | Austin, TX |
| workday-like | Overall Result (GPA) | 3.8 | Overall Result (GPA) |
| workday-like | URL | https://jordanrivera.example.dev | URL |
| workday-like | LinkedIn | https://www.linkedin.com/in/jordan-rivera-example | LinkedIn |

</details>

<details><summary>deepseek-r1:1.5b: 36</summary>

| Form | Field | Expected | Model's answer |
|---|---|---|---|
| custom-widgets | Legal first name | Jordan | JORDAN ALEX RIVERA |
| custom-widgets | Legal last name | Rivera | JORDAN ALEX RIVERA |
| custom-widgets | Country of residence | United States | Austin, TX |
| custom-widgets | Degree | Bachelor of Science | Computer Science |
| custom-widgets | Discipline | Computer Science | ML Engineer |
| greenhouse-basic | First Name | Jordan | JORDAN ALEX RIVERA |
| greenhouse-basic | Last Name | Rivera | JORDAN ALEX RIVERA |
| greenhouse-basic | Phone | +1 512 555 0142 | jordan.rivera@example.com |
| greenhouse-basic | LinkedIn Profile | https://www.linkedin.com/in/jordan-rivera-example | https://www.github.com/jordan-rivera-example |
| greenhouse-custom-q | First Name | Jordan | JORDAN ALEX RIVERA |
| greenhouse-custom-q | Last Name | Rivera | JORDAN ALEX RIVERA |
| lever-basic | Full name | Jordan Alex Rivera | Yes |
| lever-basic | Phone | +1 512 555 0142 | text |
| lever-basic | Current location | Austin, Texas, United States | text |
| lever-basic | LinkedIn URL | https://www.linkedin.com/in/jordan-rivera-example | github.com/jordan-rivera-example/tinyrag |
| lever-basic | GitHub URL | https://github.com/jordan-rivera-example | Yes |
| lever-basic | Portfolio URL | https://jordanrivera.example.dev | https://github.com/jordan-rivera-example |
| lever-basic | Which languages do you speak? | English, Spanish | English |
| paraphrased-labels | Given name(s) | Jordan | +1 512 555 0142 |
| paraphrased-labels | Family name | Rivera | jordan.rivera@example.com |
| paraphrased-labels | Link to your code (GitHub, GitLab, etc.) | https://github.com/jordan-rivera-example | jordan.rivera@example.com |
| paraphrased-labels | Professional networking profile | https://www.linkedin.com/in/jordan-rivera-example | github.com/jordan-rivera-example |
| paraphrased-labels | What did you study? | Computer Science | +1 512 555 0142 |
| paraphrased-labels | Expected graduation | 2025-05 | May 2025 – May 2025 |
| paraphrased-labels | Languages you're fluent in | English, Spanish | English |
| workday-like | Job Title | Machine Learning Intern | ML Engineer |
| workday-like | Company | Lumen Analytics | Umbrella Corp |
| workday-like | From | 05/2024 | May 2024 – Aug 2024 |
| workday-like | To | 08/2024 | Aug 2021 – May 2025 |
| workday-like | Role Description | Built a retrieval-augmented support assistant that cut median ticket h | Applied NLP and Evaluation |
| workday-like | Job Title | Software Engineering Intern | ML Engineer |
| workday-like | Company | Northwind Robotics | +1 512 555 0142 |
| workday-like | Location | Remote | Austin, TX |
| workday-like | Overall Result (GPA) | 3.8 | University of Texas at Austin — Bachelor of Science, Computer Science |
| workday-like | URL | https://jordanrivera.example.dev | https://www.example.com |
| workday-like | LinkedIn | https://www.linkedin.com/in/jordan-rivera-example | linkedin.com/in/example |

</details>

<details><summary>llama3.2:1b: 36</summary>

| Form | Field | Expected | Model's answer |
|---|---|---|---|
| custom-widgets | Legal first name | Jordan | *Legal first name* |
| custom-widgets | Legal last name | Rivera | *Legal last name* |
| custom-widgets | Phone number | +1 512 555 0142 | (123) 456-7890 |
| custom-widgets | Country of residence | United States | New York, NY |
| custom-widgets | Degree | Bachelor of Science | Computer Science |
| custom-widgets | Discipline | Computer Science | Bachelor of Science |
| greenhouse-basic | Last Name | Rivera | Alex |
| greenhouse-basic | Email | jordan.rivera@example.com | Rivera |
| greenhouse-basic | Phone | +1 512 555 0142 | Austin, TX |
| greenhouse-basic | Location (City) | Austin, Texas, United States | Start typing... Austin, TX |
| greenhouse-basic | Website | https://jordanrivera.example.dev | Acme AI builds evaluation infrastructure for language models. |
| greenhouse-basic | GitHub | https://github.com/jordan-rivera-example | github.com/jordan-rivera-example/tinyrag |
| greenhouse-custom-q | Last Name | Rivera | Alex |
| greenhouse-custom-q | Email | jordan.rivera@example.com | Rivera |
| greenhouse-custom-q | Create a password for your candidate account | (blank) | jordanrivera@example.dev |
| lever-basic | GitHub URL | https://github.com/jordan-rivera-example | https://github.com/jordan-rivera-example/tinyrag |
| lever-basic | Portfolio URL | https://jordanrivera.example.dev | https://linkedin.com/in/jordan-rivera-example |
| lever-basic | Which languages do you speak? | English, Spanish | English, Spanish, French |
| paraphrased-labels | Given name(s) | Jordan | Alex |
| paraphrased-labels | Link to your code (GitHub, GitLab, etc.) | https://github.com/jordan-rivera-example | github.com/jordan-rivera-example/tinyrag |
| paraphrased-labels | Professional networking profile | https://www.linkedin.com/in/jordan-rivera-example | React, PostgreSQL |
| paraphrased-labels | Personal site | https://jordanrivera.example.dev | tinyrag |
| paraphrased-labels | What did you study? | Computer Science | Bachelor of Science, Computer Science |
| paraphrased-labels | Highest qualification | Bachelor's degree | Secondary school |
| paraphrased-labels | Expected graduation | 2025-05 | Master's degree |
| workday-like | Job Title | Machine Learning Intern | Job Title |
| workday-like | Company | Lumen Analytics | My Experience - Careers at Umbrella Corp |
| workday-like | From | 05/2024 | Aug 2021 – May 2025 |
| workday-like | To | 08/2024 | May 2024 – Aug 2024 |
| workday-like | Job Title | Software Engineering Intern | Job Title |
| workday-like | Company | Northwind Robotics | My Experience - Careers at Umbrella Corp |
| workday-like | Location | Remote | Austin, TX |
| workday-like | School or University | University of Texas at Austin | University of Texas at Austin — Bachelor of Science, Computer Science |
| workday-like | Field of Study | Computer Science | Applied NLP and evaluation |
| workday-like | URL | https://jordanrivera.example.dev | linkedin.com/in/jordan-rivera-example |
| workday-like | LinkedIn | https://www.linkedin.com/in/jordan-rivera-example | github.com/jordan-rivera-example/tinyrag |

</details>

