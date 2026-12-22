// Reads every project. The list is small (tens of rows), so it ships whole and the
// client searches and pages it locally — no per-keystroke round trips.

import { sharedReads } from '@/lib/sheets';
import { listProjects, createProject, updateProjectLockCode } from '@/lib/projects';
import { writeRoute } from '@/lib/maintenance.mjs';
import { signedIn } from '@/lib/signIn.mjs';

// Page-load read: identical Sheets reads are shared with other page loads (lib/readCache.mjs)
export const GET = signedIn(sharedReads(async () => {
  try {
    // Creation order (rows are appended), so the tail is newest
    return Response.json({ projects: await listProjects(), fetchedAt: Date.now() });

  } catch (err) {
    console.error('Projects read error:', err.message);
    return Response.json({ error: 'Could not load projects' }, { status: 500 });
  }
}));

export const POST = signedIn(writeRoute(async req => {
  try {
    const body   = await req.json();
    const result = await createProject({
      displayAddress: body.displayAddress,
      clientName:     body.clientName,
      startDate:      body.startDate,
      lockCode:       body.lockCode,
      force:          body.force === true,
    });

    if (!result.ok) {
      const { status, ...rest } = result;
      return Response.json(rest, { status: status || 400 });
    }
    return Response.json(result);

  } catch (err) {
    console.error('Project create error:', err.message);
    return Response.json({ error: 'Could not create the project' }, { status: 500 });
  }
}));

// Only the lock code is editable from the app. The address and client are joined
// against by other tabs, and the status is driven from the workbook, so neither
// belongs behind a phone-sized form.
export const PATCH = signedIn(writeRoute(async req => {
  try {
    const body   = await req.json();
    const result = await updateProjectLockCode({ code: body.code, lockCode: body.lockCode });

    if (!result.ok) {
      const { status, ...rest } = result;
      return Response.json(rest, { status: status || 400 });
    }
    return Response.json(result);

  } catch (err) {
    console.error('Project update error:', err.message);
    return Response.json({ error: 'Could not save the lock code' }, { status: 500 });
  }
}));
