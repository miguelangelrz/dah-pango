import {
  ATTENDANCE_STATES,
  type AttendanceOrigin,
  type AttendanceState,
  DOCUMENT_TYPES,
  type EnrollmentAction,
  LEGAL_DOCUMENT_KINDS,
  type LegalDocumentKind,
  type Permission,
  type RequestStatus,
  type Role,
} from '@dah-pango/domain';
import { z } from 'zod';

// Shared request and response shapes for the API and the web app.

export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida');

export const documentType = z.enum(DOCUMENT_TYPES, 'Elige el tipo de documento');

const documentNumber = z
  .string()
  .trim()
  .min(3, 'Escribe el número de documento')
  .max(20, 'El número de documento es muy largo');

const phone = z
  .string()
  .trim()
  .regex(/^\+?[\d\s-]{7,20}$/, 'Escribe un número de celular válido');

const fullName = z.string().trim().min(3, 'Escribe tu nombre completo').max(120);

export const PASSWORD_MIN_LENGTH = 8;

export const login = z.object({
  documentType,
  documentNumber,
  password: z.string().min(1, 'Escribe tu contraseña').max(128),
});
export type Login = z.infer<typeof login>;

export const signup = z.object({
  fullName,
  documentType,
  documentNumber,
  phone,
  password: z
    .string()
    .min(PASSWORD_MIN_LENGTH, `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres`)
    .max(128, 'La contraseña es muy larga'),
});
export type Signup = z.infer<typeof signup>;

/** Minors (TI) need a guardian, who must be an adult. */
export const guardian = z.object({
  fullName,
  documentType: z.enum(['CC', 'CE', 'PA'], 'Elige el documento del acudiente'),
  documentNumber,
  phone,
});
export type Guardian = z.infer<typeof guardian>;

export const acceptLegalDocuments = z.object({
  legalDocumentIds: z.array(z.uuid()).min(1),
  guardian: guardian.optional(),
});
export type AcceptLegalDocuments = z.infer<typeof acceptLegalDocuments>;

export interface PendingLegalDocument {
  id: string;
  kind: LegalDocumentKind;
  version: string;
  body: string;
  /** The earlier version they accepted, when this one is an update. */
  acceptedVersion: string | null;
}

/** A version anyone can read, as GET /legal-documents/current returns it. */
export interface PublishedLegalDocument {
  id: string;
  kind: LegalDocumentKind;
  version: string;
  body: string;
  publishedAt: string;
}

/** One acceptance of the logged-in person, as GET /auth/consents returns it. */
export interface MyConsent {
  legalDocumentId: string;
  kind: LegalDocumentKind;
  version: string;
  acceptedAt: string;
  /** Who accepted for a minor. */
  guardianName: string | null;
}

/** A version in the directors' list, with how many accounts accepted it. */
export interface LegalDocumentVersionSummary extends PublishedLegalDocument {
  publishedByName: string | null;
  current: boolean;
  acceptedCount: number;
}

/** GET /admin/legal-documents: every version, newest first, and the accounts that exist. */
export interface LegalDocumentHistory {
  versions: LegalDocumentVersionSummary[];
  accountCount: number;
}

export const publishLegalDocument = z.object({
  kind: z.enum(LEGAL_DOCUMENT_KINDS, 'Elige el documento'),
  version: z.string().trim().min(1, 'Escribe el nombre de la versión').max(40, 'El nombre de la versión es muy largo'),
  body: z.string().trim().min(1, 'Escribe el texto del documento').max(100_000, 'El texto es muy largo'),
});
export type PublishLegalDocument = z.infer<typeof publishLegalDocument>;

/** The logged-in person, as GET /auth/me returns it. */
export interface Me {
  id: string;
  fullName: string;
  documentType: z.infer<typeof documentType>;
  documentNumber: string;
  roles: { role: Role; programId: string | null }[];
  /** What the app lets them do, from their roles (directors and super admins: everything). */
  permissions: Permission[];
  needsGuardian: boolean;
  pendingLegalDocuments: PendingLegalDocument[];
}

// Attendance (teachers, directors and super admins)

export const attendanceMarks = z.object({
  marks: z
    .array(z.object({ personId: z.uuid(), state: z.enum(ATTENDANCE_STATES) }))
    .min(1)
    .max(200),
});
export type AttendanceMarks = z.infer<typeof attendanceMarks>;

export const addMakeup = z.object({ personId: z.uuid() });
export type AddMakeup = z.infer<typeof addMakeup>;

/** A walk-in: phone is required; with a document, their history joins their account later. */
export const addWalkIn = z
  .object({
    fullName: z.string().trim().min(3, 'Escribe el nombre completo').max(120),
    phone,
    documentType: documentType.optional(),
    documentNumber: z.string().trim().max(20, 'El número de documento es muy largo').optional(),
  })
  .refine((w) => !w.documentNumber || w.documentType, { message: 'Elige el tipo de documento' });
export type AddWalkIn = z.infer<typeof addWalkIn>;

/** Hand a sesión to another teacher, or to a guest known only by name. */
export const handOffSession = z.union([
  z.object({ teacherId: z.uuid() }),
  z.object({
    guest: z.object({
      fullName: z.string().trim().min(3, 'Escribe el nombre del profe invitado').max(120),
      phone: phone.optional(),
    }),
  }),
]);
export type HandOffSession = z.infer<typeof handOffSession>;

export interface AttendanceSessionSummary {
  id: string;
  course: { id: string; title: string; style: string | null; kind: CourseKind };
  program: { id: string; name: string; accentColor: string | null } | null;
  startsAt: string; // ISO instant
  endsAt: string;
  locksAt: string;
  status: 'scheduled' | 'cancelled' | 'rescheduled';
  locked: boolean;
  modality: 'on_site' | 'online';
  room: string | null;
  teacher: { id: string; fullName: string; hasAccount: boolean };
  /** True when the person asking is the session's teacher. */
  mine: boolean;
  counts: { listed: number; marked: number };
}

export interface AttendanceDay {
  date: string;
  sessions: AttendanceSessionSummary[];
  /** Earlier sesiones still open with students left to mark, oldest first. */
  pending: AttendanceSessionSummary[];
}

export interface RosterRow {
  personId: string;
  fullName: string;
  document: string | null; // 'CC 1020345678'
  origin: AttendanceOrigin;
  state: AttendanceState | null;
  /** The student sent an absence notice for this sesión. */
  noticeSent: boolean;
  /** Repositions balance in the programa this sesión counts against, when there is one. */
  balance: number | null;
  hasAccount: boolean;
}

export interface AttendanceSessionDetail extends AttendanceSessionSummary {
  topic: string | null;
  canEdit: boolean;
  /** Why the list is read-only or partly closed, in Spanish; null when everything is open. */
  notice: string | null;
  /** Whether present/absent can be marked yet (from the session's start on). */
  canMarkNow: boolean;
  roster: RosterRow[];
  handoffs: { from: string; to: string; madeAt: string }[];
}

export interface PersonMatch {
  id: string;
  fullName: string;
  document: string | null;
  /** Already on this sesión's list. */
  listed: boolean;
}

export interface TeacherOption {
  id: string;
  fullName: string;
  hasAccount: boolean;
}

// Students: Mis clases and absence notices

export const absenceNoticeInput = z.object({ note: z.string().trim().max(500, 'El mensaje es muy largo').optional() });
export type AbsenceNoticeInput = z.infer<typeof absenceNoticeInput>;

export interface ProgramRef {
  id: string;
  name: string;
  accentColor: string | null;
}

export interface StudentSession {
  id: string;
  course: { id: string; title: string; style: string | null; kind: CourseKind };
  program: ProgramRef | null;
  startsAt: string; // ISO instant
  endsAt: string;
  status: 'scheduled' | 'cancelled' | 'rescheduled';
  modality: 'on_site' | 'online';
  room: string | null;
  teacherName: string;
  origin: AttendanceOrigin;
  state: AttendanceState | null;
  noticeSent: boolean;
  /** Last moment to send an absence notice from the app. */
  noticeUntil: string;
  canNotify: boolean;
  locked: boolean;
}

export interface StudentDay {
  date: string; // Bogotá calendar day
  sessions: StudentSession[];
}

/** GET /student/sessions: the first days with clases from `from` on (three at most). */
export interface StudentClassDays {
  from: string;
  days: StudentDay[];
  /** Where the previous and next three class days start; null when there are none. */
  prevFrom: string | null;
  nextFrom: string | null;
}

/** GET /student/makeup-balances: one per programa the student is in or has a balance in. */
export interface MakeupBalance {
  program: ProgramRef;
  balance: number;
}

// Students: Mis programas (their clases per programa) and requests to change them

export interface ClassSlot {
  weekday: number; // 1 = Monday ... 7 = Sunday
  startsAt: string; // 'HH:MM'
  endsAt: string;
}

/** A weekly clase as the student sees it when managing their programas. */
export interface StudentCourse {
  id: string;
  title: string;
  style: string | null;
  slots: ClassSlot[];
  teacherName: string | null;
  modality: 'on_site' | 'online';
  room: string | null;
}

/** A clase the student is in, with the dates they can drop off its list. */
export interface EnrolledCourse extends StudentCourse {
  /** The first day they can stop appearing on the list: today, or tomorrow if today's clase started. */
  leaveFrom: string;
  /** The last day of their inscripción (usually the end of the semestre). */
  enrolledUntil: string;
}

/**
 * GET /student/programs: the programas the student has clases in from today on, then
 * general clases (program null) if they have any. Programas without clases are left out.
 */
export interface StudentProgram {
  program: ProgramRef | null;
  courses: EnrolledCourse[];
}

/** GET /student/course-options: a clase the student could add, or change one for. */
export interface CourseOption extends StudentCourse {
  /** Titles of the student's clases it overlaps; it can't be picked while not empty. */
  clashesWith: string[];
  /** The student already asked to add it (or to change to it). */
  requested: boolean;
}

/** GET /student/enrollment-requests: the student's requests this semestre, newest first. */
export interface StudentEnrollmentRequest {
  id: string;
  action: EnrollmentAction;
  status: RequestStatus;
  /** The programa the request belongs to; null for general clases. */
  program: ProgramRef | null;
  /** The clase to add or change to. */
  course: { id: string; title: string } | null;
  /** The clase to change. */
  replacesCourse: { id: string; title: string } | null;
  /** The student's message to the director. */
  note: string | null;
  createdAt: string;
  /** The day the director set for the change to start, once approved. */
  approvedStart: string | null;
  /** When a director approved or denied it. */
  reviewedAt: string | null;
  /** The director's answer. */
  reply: string | null;
}

const requestNote = z.string().trim().max(500, 'El mensaje es muy largo').optional();

export const joinRequestInput = z.object({ courseId: z.uuid(), note: requestNote });
export type JoinRequestInput = z.infer<typeof joinRequestInput>;

export const swapRequestInput = z.object({ replacesCourseId: z.uuid(), courseId: z.uuid(), note: requestNote });
export type SwapRequestInput = z.infer<typeof swapRequestInput>;

/** POST /student/courses/:id/leave: from `leaveOn` the student no longer appears on the list. */
export const leaveCourseInput = z.object({ leaveOn: isoDate });
export type LeaveCourseInput = z.infer<typeof leaveCourseInput>;

export interface CourseLeaveResult {
  courseId: string;
  leaveOn: string;
  /** Pending requests to change this clase, withdrawn because it was cancelled. */
  withdrawnRequests: number;
}

// Directors: reviewing students' requests to add or change a clase

/** The student behind a request, with what a director needs to reach them. */
export interface RequestStudent {
  id: string;
  fullName: string;
  documentType: string | null;
  documentNumber: string | null;
  phone: string;
}

export const REVIEW_LISTS = ['pending', 'reviewed'] as const;
export type ReviewList = (typeof REVIEW_LISTS)[number];

/**
 * GET /director/enrollment-requests?list=pending|reviewed: this semestre's requests, pending
 * ones oldest first, reviewed ones (approved or denied) newest first.
 */
export interface DirectorEnrollmentRequest {
  id: string;
  action: EnrollmentAction;
  status: RequestStatus;
  student: RequestStudent;
  /** The programa the request belongs to; null for general clases. */
  program: ProgramRef | null;
  /** The clase to add or change to. */
  course: StudentCourse | null;
  /** The clase to change. */
  replacesCourse: StudentCourse | null;
  note: string | null;
  createdAt: string;
  /** Pending only: the days the change can start on, and the student's clases it would overlap. */
  review: {
    earliestStart: string;
    latestStart: string;
    clashesWith: string[];
  } | null;
  approvedStart: string | null;
  reviewedAt: string | null;
  reviewedByName: string | null;
  reply: string | null;
}

const directorReply = z.string().trim().max(500, 'La respuesta es muy larga').optional();

/** POST /director/enrollment-requests/:id/approve: the change starts on `startsOn`. */
export const approveRequestInput = z.object({ startsOn: isoDate, reply: directorReply });
export type ApproveRequestInput = z.infer<typeof approveRequestInput>;

/** POST /director/enrollment-requests/:id/deny */
export const denyRequestInput = z.object({ reply: directorReply });
export type DenyRequestInput = z.infer<typeof denyRequestInput>;

// Makeup requests: a student asks to attend a sesión of another clase as a reposición

/** A sesión as a makeup request shows it. */
export interface MakeupSession {
  id: string;
  course: { id: string; title: string; style: string | null };
  program: ProgramRef | null;
  startsAt: string; // ISO instant
  endsAt: string;
  status: 'scheduled' | 'cancelled' | 'rescheduled';
  modality: 'on_site' | 'online';
  room: string | null;
  teacherName: string;
}

/**
 * GET /student/makeup-options: upcoming sesiones of the student's programas (and general
 * clases) they could attend as a reposición, soonest first.
 */
export interface MakeupOption extends MakeupSession {
  /** Titles of the student's own clases it overlaps; it can't be picked while not empty. */
  clashesWith: string[];
  /** The student already asked for it. */
  requested: boolean;
}

/** POST /student/makeup-requests */
export const makeupRequestInput = z.object({ sessionId: z.uuid(), note: requestNote });
export type MakeupRequestInput = z.infer<typeof makeupRequestInput>;

/** GET /student/makeup-requests: the student's makeup requests this semestre, newest first. */
export interface StudentMakeupRequest {
  id: string;
  status: RequestStatus;
  /** The programa whose credit it uses (for a general clase, the one of the last Falta con aviso). */
  program: ProgramRef;
  session: MakeupSession;
  note: string | null;
  createdAt: string;
  reviewedAt: string | null;
  reply: string | null;
}

/**
 * GET /director/makeup-requests?list=pending|reviewed: this semestre's makeup requests,
 * pending ones oldest first, reviewed ones newest first.
 */
export interface DirectorMakeupRequest {
  id: string;
  status: RequestStatus;
  student: RequestStudent;
  program: ProgramRef;
  session: MakeupSession;
  /** The student's credits in that programa right now; it can be zero or negative. */
  balance: number;
  note: string | null;
  createdAt: string;
  /** Pending only: why it can't be approved any more (the sesión ended, was cancelled...). */
  approvalProblem: string | null;
  reviewedAt: string | null;
  reviewedByName: string | null;
  reply: string | null;
}

/**
 * GET /student/makeup-movements: every movement of the student's makeup balance, newest
 * first, with the balance it left in its programa.
 */
export interface MakeupMovement {
  id: string;
  program: ProgramRef;
  delta: 1 | -1;
  reason: 'notice' | 'cancellation' | 'makeup' | 'reversal';
  /** The balance in that programa right after this movement. */
  balanceAfter: number;
  createdAt: string;
  /** The sesión that earned or used the credit. */
  session: { id: string; courseTitle: string; startsAt: string };
}

/** POST /director/makeup-requests/:id/approve and /deny */
export const answerMakeupInput = z.object({ reply: directorReply });
export type AnswerMakeupInput = z.infer<typeof answerMakeupInput>;

// Academy configuration (directors and super admins)

const termName = z.string().trim().min(3, 'Escribe el nombre del semestre').max(80, 'El nombre es muy largo');

export const termInput = z.object({ name: termName, startsOn: isoDate, endsOn: isoDate });
export type TermInput = z.infer<typeof termInput>;

export const blocksInput = z.object({
  blocks: z.array(z.object({ startsOn: isoDate, endsOn: isoDate })).min(1, 'Agrega al menos un bloque').max(12),
});
export type BlocksInput = z.infer<typeof blocksInput>;

export const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Hora inválida');

export const slotInput = z.object({
  weekday: z.int().min(1).max(7),
  startsAt: time,
  durationMinutes: z
    .int('La duración va en minutos')
    .min(15, 'La clase dura al menos 15 minutos')
    .max(360, 'La clase dura máximo 6 horas'),
});
export type SlotInput = z.infer<typeof slotInput>;

export const courseSlotsInput = z.object({ slots: z.array(slotInput).max(14) });
export type CourseSlotsInput = z.infer<typeof courseSlotsInput>;

export interface AdminBlock {
  id: string;
  number: number;
  startsOn: string;
  endsOn: string;
}

export interface AdminTerm {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
  blocks: AdminBlock[];
  sessionCount: number;
  enrollmentCount: number;
}

export interface AdminSlot {
  weekday: number;
  startsAt: string; // 'HH:MM'
  endsAt: string;
  durationMinutes: number;
}

export interface AdminCourse {
  id: string;
  title: string;
  kind: 'weekly' | 'special';
  modality: 'on_site' | 'online';
  program: { id: string; name: string; accentColor: string | null } | null;
  startsOn: string | null;
  endsOn: string | null;
  slots: AdminSlot[];
}

/** What happened to the sesiones after a schedule or calendar change. */
export interface SessionSyncSummary {
  created: number;
  updated: number;
  removed: number;
  /** Dropped by the new schedule but already with records: a director cancels them by hand. */
  kept: number;
}

// Special clases: one-off dates with their own list

export type CourseKind = 'weekly' | 'special';

const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Hora inválida');
const optionalText = (max: number, message: string) =>
  z
    .string()
    .trim()
    .max(max, message)
    .optional()
    .transform((v) => v || undefined);

/** Who teaches it: a teacher of the academy, or a guest known only by name. */
export const specialTeacherInput = z.union([
  z.object({ teacherId: z.uuid() }),
  z.object({
    guest: z.object({
      fullName: z.string().trim().min(3, 'Escribe el nombre del profe invitado').max(120),
      phone: phone.optional(),
    }),
  }),
]);

/** POST /director/special-classes and PUT /director/special-classes/:id */
export const specialClassInput = z
  .object({
    title: z.string().trim().min(3, 'Escribe el nombre de la clase').max(80, 'El nombre es muy largo'),
    style: optionalText(40, 'El estilo es muy largo'),
    description: optionalText(1000, 'La descripción es muy larga'),
    programId: z.uuid().nullable(),
    date: isoDate,
    startsAt: clockTime,
    endsAt: clockTime,
    teacher: specialTeacherInput,
    modality: z.enum(['on_site', 'online']),
    room: optionalText(60, 'El salón es muy largo'),
    onlineUrl: z
      .url('Escribe un enlace válido (https://...)')
      .max(300)
      .optional()
      .or(z.literal('').transform(() => undefined)),
  })
  .refine((c) => c.modality === 'on_site' || c.onlineUrl, {
    message: 'Una clase en línea necesita el enlace',
    path: ['onlineUrl'],
  });
export type SpecialClassInput = z.input<typeof specialClassInput>;

export const SPECIAL_CLASS_LISTS = ['upcoming', 'past'] as const;
export type SpecialClassList = (typeof SPECIAL_CLASS_LISTS)[number];

/** A special clase (a course of kind `special`) with its one sesión. */
export interface SpecialClass {
  id: string; // the clase (course)
  sessionId: string;
  title: string;
  style: string | null;
  description: string | null;
  program: ProgramRef | null;
  startsAt: string; // ISO instant
  endsAt: string;
  status: 'scheduled' | 'cancelled' | 'rescheduled';
  modality: 'on_site' | 'online';
  room: string | null;
  teacherName: string;
  /** People signed up ahead (cancelled sign-ups left out). */
  signupCount: number;
}

export interface SpecialSignupRow {
  personId: string;
  fullName: string;
  document: string | null;
  phone: string;
  signedUpAt: string;
  /** Marked on the list once the clase started, or null. */
  state: AttendanceState | null;
}

/** What a director sees and edits. */
export interface DirectorSpecialClass extends SpecialClass {
  teacher: { id: string; fullName: string; hasAccount: boolean };
  onlineUrl: string | null;
  /** Why it can't be edited any more, or null. */
  editProblem: string | null;
  /** People who came without signing up, added at the door. */
  walkInCount: number;
}

export interface DirectorSpecialClassDetail extends DirectorSpecialClass {
  signups: SpecialSignupRow[];
}

/** What a student sees in the list of upcoming special clases. */
export interface StudentSpecialClass extends SpecialClass {
  signedUp: boolean;
  /** Only shown to people signed up. */
  onlineUrl: string | null;
  /** Their own sesiones it overlaps. */
  clashesWith: string[];
  /** Why they can't sign up now, or null. */
  signupProblem: string | null;
  /** Why they can't take their sign-up back now, or null (only when signed up). */
  cancelProblem: string | null;
}
