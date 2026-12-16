import { z } from "zod";

/** Partial dates as entered on forms: "2024", "2024-06", "2024-06-15". */
const PartialDate = z.string().regex(/^\d{4}(-\d{2}(-\d{2})?)?$/, "expected YYYY, YYYY-MM or YYYY-MM-DD");

const opt = z.string().min(1).optional();

export const IdentitySchema = z.object({
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  middleName: opt,
  preferredName: opt,
  pronouns: opt,
});

export const AddressSchema = z.object({
  line1: opt,
  line2: opt,
  city: opt,
  state: opt,
  postalCode: opt,
  country: opt,
});

export const ContactSchema = z.object({
  email: z.string().min(3),
  phone: opt,
  phoneCountryCode: opt,
  address: AddressSchema.default({}),
});

export const LinksSchema = z.object({
  linkedin: opt,
  github: opt,
  portfolio: opt,
  website: opt,
  twitter: opt,
  other: z.array(z.object({ label: z.string(), url: z.string() })).default([]),
});

export const DocumentRefSchema = z.object({
  /** id of the stored file in the backend `documents` table */
  id: z.string(),
  filename: z.string(),
  mime: z.string(),
});

export const EducationSchema = z.object({
  school: z.string().min(1),
  degree: opt,
  major: opt,
  minor: opt,
  gpa: opt,
  startDate: PartialDate.optional(),
  endDate: PartialDate.optional(),
  coursework: z.array(z.string()).default([]),
  honors: z.array(z.string()).default([]),
});

export const ExperienceSchema = z.object({
  company: z.string().min(1),
  title: z.string().min(1),
  type: z.enum(["internship", "full-time", "part-time", "contract", "research", "volunteer"]).optional(),
  location: opt,
  startDate: PartialDate.optional(),
  /** undefined endDate + current=true means ongoing */
  endDate: PartialDate.optional(),
  current: z.boolean().default(false),
  bullets: z.array(z.string()).default([]),
  techStack: z.array(z.string()).default([]),
});

export const ProjectSchema = z.object({
  name: z.string().min(1),
  role: opt,
  startDate: PartialDate.optional(),
  endDate: PartialDate.optional(),
  description: opt,
  bullets: z.array(z.string()).default([]),
  techStack: z.array(z.string()).default([]),
  links: z.array(z.string()).default([]),
  results: z.array(z.string()).default([]),
});

export const SkillsSchema = z.object({
  languages: z.array(z.string()).default([]),
  frameworks: z.array(z.string()).default([]),
  tools: z.array(z.string()).default([]),
  spokenLanguages: z.array(z.object({ language: z.string(), proficiency: opt })).default([]),
});

export const WorkAuthSchema = z.object({
  /** country name → authorized to work there without restrictions */
  authorizedToWork: z.record(z.string(), z.boolean()).default({}),
  requiresSponsorship: z.boolean().optional(),
  visaStatus: opt,
});

export const PreferencesSchema = z.object({
  desiredRoles: z.array(z.string()).default([]),
  salaryExpectation: opt,
  noticePeriod: opt,
  earliestStartDate: opt,
  willingToRelocate: z.boolean().optional(),
  remotePreference: z.enum(["remote", "hybrid", "onsite", "any"]).optional(),
});

/** Each EEO answer is the user's explicit choice, e.g. "Decline to self-identify". Never inferred. */
export const EeoSchema = z.object({
  gender: opt,
  race: opt,
  hispanicOrLatino: opt,
  veteranStatus: opt,
  disabilityStatus: opt,
  sexualOrientation: opt,
});

export const EligibilitySchema = z.object({
  over18: z.boolean().optional(),
  hasDriversLicense: z.boolean().optional(),
  willingBackgroundCheck: z.boolean().optional(),
});

export const AnswerBankEntrySchema = z.object({
  question: z.string().min(1),
  answer: z.string().min(1),
  /** ISO timestamp the user approved this answer */
  savedAt: z.string().optional(),
});

export const ProfileSchema = z.object({
  identity: IdentitySchema,
  contact: ContactSchema,
  links: LinksSchema.default({ other: [] }),
  documents: z
    .object({ resume: DocumentRefSchema.optional(), coverLetter: DocumentRefSchema.optional(), transcript: DocumentRefSchema.optional() })
    .default({}),
  headline: opt,
  summary: opt,
  education: z.array(EducationSchema).default([]),
  experience: z.array(ExperienceSchema).default([]),
  projects: z.array(ProjectSchema).default([]),
  skills: SkillsSchema.default({ languages: [], frameworks: [], tools: [], spokenLanguages: [] }),
  certifications: z.array(z.object({ name: z.string(), issuer: opt, date: PartialDate.optional() })).default([]),
  awards: z.array(z.object({ name: z.string(), issuer: opt, date: PartialDate.optional() })).default([]),
  publications: z.array(z.object({ title: z.string(), venue: opt, date: PartialDate.optional(), url: opt })).default([]),
  workAuth: WorkAuthSchema.default({ authorizedToWork: {} }),
  preferences: PreferencesSchema.default({ desiredRoles: [] }),
  eeo: EeoSchema.default({}),
  eligibility: EligibilitySchema.default({}),
  answerBank: z.array(AnswerBankEntrySchema).default([]),
});

export type Profile = z.infer<typeof ProfileSchema>;
export type ProfileInput = z.input<typeof ProfileSchema>;
export type Education = z.infer<typeof EducationSchema>;
export type Experience = z.infer<typeof ExperienceSchema>;
export type Project = z.infer<typeof ProjectSchema>;
export type AnswerBankEntry = z.infer<typeof AnswerBankEntrySchema>;
