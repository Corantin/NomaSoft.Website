import { NextRequest } from 'next/server';
import { z } from 'zod/v4';
import { issuer } from '@/lib/mcp/oauth';
import * as board from '@/lib/crm/handlers/board';
import * as tasks from '@/lib/crm/handlers/tasks';
import * as hours from '@/lib/crm/handlers/hours';
import * as notes from '@/lib/crm/handlers/notes';
import {
  edit,
  editWork,
  move,
  receive,
  addCharge,
  issue,
  work,
  saveLink,
  removeLink,
} from '@/lib/crm/model';
import { projectTask, taskOrder } from '@/lib/crm/task';
import { maxNoteLength, maxNoteBytes } from '@/lib/crm/note';
const project = z.object({ project: z.string().uuid() });
const ctx = (project: string) => ({ params: { project } });
function request(path: string, body?: unknown) {
  return new NextRequest(issuer + '/api/crm' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'x-nomasoft-crm': '1',
      ...(body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
    },
    body:
      body === undefined
        ? undefined
        : body instanceof FormData
          ? body
          : JSON.stringify(body),
  });
}
function tool<S extends z.ZodObject>(
  name: string,
  description: string,
  schema: S,
  readOnlyHint: boolean,
  run: (args: z.output<S>) => Promise<Response>,
) {
  return {
    definition: {
      name,
      description,
      inputSchema: z.toJSONSchema(schema, { io: 'input', target: 'draft-7' }),
      annotations: { readOnlyHint, openWorldHint: false },
    },
    call: (args: unknown) => run(schema.parse(args)),
  };
}
export const crmTools = [
  tool(
    'crm_board',
    'Read all projects and customers, labeled project links with IDs and URLs, stages, next actions, task counts, installments, payments, fixed-installment totals and the current board version. Filter the result for board search or closed projects.',
    z.object({}),
    true,
    () => board.GET(),
  ),
  tool(
    'crm_save_project',
    'Create or edit a customer and project. Use UUIDs for new records and the latest board version. Hourly and prepaid projects can set hourlyRateCents in CAD cents per hour or clear it with null. Preserve other fields when editing.',
    edit.omit({ action: true }),
    false,
    (a) => board.POST(request('', { ...a, action: 'save' })),
  ),
  tool(
    'crm_save_project_link',
    'Add or edit a labeled HTTP or HTTPS project link. Use a new UUID to add, or the existing link ID to edit. Read crm_board for links and the current version.',
    saveLink.omit({ action: true }),
    false,
    (a) => board.POST(request('', { ...a, action: 'saveLink' })),
  ),
  tool(
    'crm_remove_project_link',
    'Remove a labeled project link using its ID and the current version from crm_board.',
    removeLink.omit({ action: true }),
    false,
    (a) => board.POST(request('', { ...a, action: 'removeLink' })),
  ),
  tool(
    'crm_move_project',
    'Move a card to a pipeline stage using the latest board version.',
    move.omit({ action: true }),
    false,
    (a) => board.POST(request('', { ...a, action: 'move' })),
  ),
  tool(
    'crm_add_installment',
    'Add an installment in CAD cents to a fixed-installment project. Use an empty due date for milestone-based installments without a calendar date. Reuse its UUID on retry.',
    addCharge.omit({ action: true }),
    false,
    (a) => board.POST(request('', { ...a, action: 'charge' })),
  ),
  tool(
    'crm_issue_installment',
    'Mark an installment issued on a fixed-installment project.',
    issue.omit({ action: true }),
    false,
    (a) => board.POST(request('', { ...a, action: 'issue' })),
  ),
  tool(
    'crm_record_payment',
    'Record a payment in CAD cents. For hourly and prepaid-hours projects, mark the hours already logged on that project as paid. Reuse its UUID on retry.',
    receive.omit({ action: true }),
    false,
    (a) => board.POST(request('', { ...a, action: 'payment' })),
  ),
  tool(
    'crm_list_tasks',
    'Read ordered tasks and revisions for a project.',
    project,
    true,
    (a) => tasks.GET(request('/tasks'), ctx(a.project)),
  ),
  tool(
    'crm_save_task',
    'Create, edit, complete or reopen a task. Start a new UUID at revision zero.',
    project.extend({ task: projectTask }),
    false,
    (a) => tasks.POST(request('/tasks', a.task), ctx(a.project)),
  ),
  tool(
    'crm_reorder_tasks',
    'Set task priority using the full ordered list of IDs and revisions.',
    project.extend(taskOrder.shape),
    false,
    (a) => tasks.POST(request('/tasks', { order: a.order }), ctx(a.project)),
  ),
  tool(
    'crm_hours_summary',
    'Read total logged minutes by project ID across all team members, including projects with zero time. Set includeUnpaid to return totalMinutes, paidMinutes, and unpaidMinutes per project. Paid and unpaid minutes can be null when payment coverage is unknown or does not apply.',
    z.object({ includeUnpaid: z.boolean().optional() }),
    true,
    ({ includeUnpaid }) =>
      hours.GET(
        request(includeUnpaid ? '/hours?summary=1&includeUnpaid=1' : '/hours?summary=1'),
      ),
  ),
  tool(
    'crm_list_hours',
    'Read project time entries from the hours sheet.',
    project,
    true,
    (a) => hours.GET(request('/hours?project=' + a.project)),
  ),
  tool(
    'crm_edit_hours',
    'Edit an existing time log in place. Supply the original row from crm_list_hours as previous and the updated row as work, preserving both IDs. When the user describes the work but omits a new description, write a concise, factual description from the conversation; do not invent work.',
    editWork.omit({ action: true }),
    false,
    (a) => hours.POST(request('/hours', { ...a, action: 'editWork' })),
  ),
  tool(
    'crm_log_hours',
    'Log time in minutes in the hours sheet. When the user omits the project or description, infer them from the current conversation and work context. Read crm_board to match the project to a real engagementId; use its title and scope to disambiguate. Describe only work actually discussed or performed, in a concise, factual phrase. Ask if multiple projects still fit or the work cannot be identified. Reuse the entry UUID on retry.',
    work,
    false,
    (a) => hours.POST(request('/hours', a)),
  ),
  tool(
    'crm_list_notes',
    'Read project notes, contact messages, links and attachment metadata.',
    project,
    true,
    (a) => notes.GET(request('/notes'), ctx(a.project)),
  ),
  tool(
    'crm_add_note',
    'Add a project note with links and optional base64 files (2 MiB total). Reuse the UUID on retry.',
    project.extend({
      id: z.string().uuid(),
      text: z.string().max(maxNoteLength),
      files: z
        .array(
          z.object({
            name: z.string().min(1).max(255),
            base64: z.base64().max(4 * Math.ceil(maxNoteBytes / 3)),
          }),
        )
        .max(10)
        .optional(),
    }),
    false,
    (a) => {
      const form = new FormData();
      form.set('id', a.id);
      form.set('text', a.text);
      for (const f of a.files ?? [])
        form.append(
          'files',
          new Blob([new Uint8Array(Buffer.from(f.base64, 'base64'))]),
          f.name,
        );
      return notes.POST(request('/notes', form), ctx(a.project));
    },
  ),
  tool(
    'crm_get_attachment',
    'Download a note attachment by zero-based index as base64.',
    project.extend({ note: z.string().uuid(), file: z.number().int().min(0).max(9) }),
    true,
    async (a) => {
      const res = await notes.GET(
        request('/notes?note=' + a.note + '&file=' + a.file),
        ctx(a.project),
      );
      if (!res.ok) return res;
      return Response.json({
        base64: Buffer.from(await res.arrayBuffer()).toString('base64'),
      });
    },
  ),
];
