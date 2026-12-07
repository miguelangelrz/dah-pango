import { blockForDate, generateBlocks, planSessions } from '@dah-pango/domain';
import { createDb, schema } from './index';
import { DEMO_DIRECTOR, DEMO_PASSWORD, DEMO_TEACHER, DEMO_TEACHER_STUDENT, seedDemo } from './seed-demo';
import { PROGRAMS, SEED_DIRECTOR, TERM_2026_2 } from './seed-data';

// Loads the 2026-2 catalog and generates its sessions. Run on an empty database.
// The director has no document or account yet: `pnpm account --director <slug>` adds them.
// Outside production it also adds simulated students and their history (`seed-demo.ts`);
// `pnpm db:seed --no-demo` leaves them out.

const withDemo = process.env.NODE_ENV !== 'production' && !process.argv.includes('--no-demo');

const PLACEHOLDER_PHONE = '0000000';

async function main() {
  const { db, client } = createDb();
  try {
    const demo = await db.transaction(async (tx) => {
      const [term] = await tx.insert(schema.term).values(TERM_2026_2).returning();
      if (!term) throw new Error('Term insert failed');

      const blockRows = await tx
        .insert(schema.block)
        .values(
          generateBlocks(term.startsOn, term.endsOn).map((b) => ({ termId: term.id, ...b })),
        )
        .returning();
      const blockRanges = blockRows.map((b) => ({
        number: b.number,
        startsOn: b.startsOn,
        endsOn: b.endsOn,
      }));

      const [director] = await tx
        .insert(schema.person)
        .values({ fullName: SEED_DIRECTOR.fullName, phone: PLACEHOLDER_PHONE })
        .returning();
      if (!director) throw new Error('Director insert failed');
      await tx.insert(schema.roleGrant).values({ personId: director.id, role: 'teacher' });

      for (const p of PROGRAMS) {
        const [program] = await tx
          .insert(schema.program)
          .values({
            slug: p.slug,
            name: p.name,
            description: p.description,
            accentColor: p.accentColor,
          })
          .returning();
        if (!program) throw new Error(`Program insert failed: ${p.slug}`);

        await tx
          .insert(schema.roleGrant)
          .values({ personId: director.id, role: 'director', programId: program.id });

        const trackIds = new Map<string, string>();
        for (const t of p.tracks) {
          const [row] = await tx
            .insert(schema.track)
            .values({ programId: program.id, ...t })
            .returning();
          if (row) trackIds.set(t.slug, row.id);
        }

        for (const c of p.courses) {
          const [course] = await tx
            .insert(schema.course)
            .values({
              programId: program.id,
              slug: c.slug,
              title: c.title,
              style: c.style,
              defaultTeacherId: director.id,
            })
            .returning();
          if (!course) throw new Error(`Course insert failed: ${c.slug}`);

          await tx
            .insert(schema.courseSlot)
            .values(c.slots.map((s) => ({ courseId: course.id, ...s })));
          await tx.insert(schema.trackCourse).values(
            c.tracks.map((slug) => {
              const trackId = trackIds.get(slug);
              if (!trackId) throw new Error(`Unknown track ${slug}`);
              return { trackId, courseId: course.id };
            }),
          );

          const sessions = planSessions(c.slots, term).map((s) => ({
            courseId: course.id,
            termId: term.id,
            blockId: blockRows.find((b) => b.number === blockForDate(blockRanges, s.date)?.number)?.id,
            startsAt: s.startsAt,
            endsAt: s.endsAt,
            teacherId: director.id,
            topic: c.topic,
          }));
          await tx.insert(schema.session).values(sessions);
        }
      }

      await tx.insert(schema.legalDocument).values([
        {
          kind: 'terms',
          version: 'borrador-1',
          body: 'Borrador. El texto final de los Términos y condiciones lo entrega la academia.',
          publishedAt: new Date(),
        },
        {
          kind: 'data_policy',
          version: 'borrador-1',
          body: 'Borrador. La Política de tratamiento de datos (Ley 1581 de 2012) la entrega la academia.',
          publishedAt: new Date(),
        },
      ]);

      return withDemo ? seedDemo(tx, term, director.id, new Date()) : null;
    });
    console.log('Seed done: 2026-2 term, 2 programs, 8 líneas, 15 clases.');
    if (demo) {
      console.log(
        `Demo: ${demo.students} students, ${demo.enrollments} inscripciones, ${demo.attendance} attendance rows (${demo.walkIns} walk-ins), ${demo.requests.enrollmentRequests} class requests and ${demo.requests.makeupRequests} makeup requests (plus answered ones in the history), ${demo.special.specialClasses} special clases with ${demo.special.signups} sign-ups.`,
      );
      console.log(
        `Demo logins (password ${DEMO_PASSWORD}): director ${DEMO_DIRECTOR.documentType} ${DEMO_DIRECTOR.documentNumber}; teacher ${DEMO_TEACHER.documentType} ${DEMO_TEACHER.documentNumber}; teacher and student ${DEMO_TEACHER_STUDENT.documentType} ${DEMO_TEACHER_STUDENT.documentNumber}; students CC 1000000100 to 1000000129, TI 1100000130 to 1100000135.`,
      );
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
