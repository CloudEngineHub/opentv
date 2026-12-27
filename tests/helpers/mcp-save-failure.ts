import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { TestContext } from 'node:test';
import type { TurnGuard } from '../../server/agents/turn-guard.ts';
import type { callOpenTvMcpTool } from '../../server/mcp/tools.ts';
import type { ProjectStore } from '../../server/projects/store.ts';
import type { CanvasDocument } from '../../shared/types.ts';

export async function checkMcpSaveFailure(
  t: TestContext, failedWrite: 'canvas' | 'project', store: ProjectStore, canvas: CanvasDocument,
  guard: TurnGuard, update: (prompt: string) => ReturnType<typeof callOpenTvMcpTool>,
) {
  const { projectId, id: canvasId } = canvas;
  const project = await store.getProject(projectId);
  const canvasFile = path.join(project.rootDir, project.canvases[0]!.file);
  const rename = fs.rename;
  let committed = false;
  const mock = t.mock.method(fs, 'rename', async (from: string, to: string) => {
    if (failedWrite === 'canvas' ? to === canvasFile : committed && to === path.join(project.rootDir, 'project.json')) {
      throw Object.assign(new Error('write failed'), { code: 'ENOSPC' });
    }
    await rename(from, to);
    if (to === canvasFile) committed = true;
  });
  const failed = await update('agent edit');
  mock.mock.restore();
  assert.equal(failed.isError, true);
  assert.equal(failed.structuredContent?.error, 'write failed');
  const saved = await store.getCanvas(projectId, canvasId);
  assert.equal(saved.nodes[1].data.prompt, failedWrite === 'canvas' ? 'two' : 'agent edit');
  assert.equal(guard.revisionConflict, false);
  const position = { x: 830, y: 470 };
  if (failedWrite === 'canvas') {
    assert.equal(guard.binding.revision, canvas.revision);
    await store.updateNode(projectId, canvasId, 'two', { position });
    assert.ok(!(await update('retry')).isError);
  } else {
    await store.updateNode(projectId, canvasId, 'two', { position, data: { prompt: 'two' } });
    const stale = await update('stale');
    assert.equal(stale.isError, true);
    assert.equal(stale.structuredContent?.code, 'CANVAS_REVISION_CONFLICT');
    assert.equal(stale.structuredContent?.expectedRevision, saved.revision);
    assert.equal(guard.revisionConflict, true);
  }
  const node = (await store.getCanvas(projectId, canvasId)).nodes[1];
  assert.equal(node.data.prompt, failedWrite === 'canvas' ? 'retry' : 'two');
  assert.deepEqual(node.position, position);
}
