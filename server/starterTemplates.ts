import type { ProjectNode, SupportedLanguage } from '../src/shared/types.ts';
import { makeId } from './store.ts';

export function buildStarterNodes(
  projectId: string,
  projectName: string,
  language: SupportedLanguage,
  ownerName: string,
): ProjectNode[] {
  const now = new Date().toISOString();

  if (language === 'html') {
    const srcFolderId = makeId('node');
    return [
      {
        id: srcFolderId,
        projectId,
        parentId: null,
        name: 'src',
        type: 'folder',
        updatedAt: now,
        updatedBy: ownerName,
      },
      {
        id: makeId('node'),
        projectId,
        parentId: srcFolderId,
        name: 'index.html',
        type: 'file',
        language: 'html',
        content: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${projectName}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: system-ui, -apple-system, sans-serif;
      background: #0f172a;
      color: #e2e8f0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 2rem;
    }
    .card {
      background: #1e293b;
      border: 1px solid #334155;
      border-radius: 12px;
      padding: 2rem;
      max-width: 440px;
      width: 100%;
    }
    h1 { font-size: 1.5rem; margin-bottom: 0.5rem; }
    p { color: #94a3b8; line-height: 1.6; margin-bottom: 1.5rem; }
    button {
      background: #3b82f6;
      color: #fff;
      border: none;
      border-radius: 8px;
      padding: 0.65rem 1.15rem;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover { background: #2563eb; }
    #count { margin-left: 0.75rem; font-variant-numeric: tabular-nums; color: #93c5fd; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${projectName}</h1>
    <p>Live collaborative HTML preview running inside a sandboxed frame. Edit this markup and click Run to refresh.</p>
    <button id="btn">Increment counter</button>
    <span id="count">0</span>
  </div>
  <script>
    let count = 0;
    document.getElementById('btn').addEventListener('click', () => {
      count += 1;
      document.getElementById('count').textContent = String(count);
    });
  </script>
</body>
</html>
`,
        updatedAt: now,
        updatedBy: ownerName,
      },
      {
        id: makeId('node'),
        projectId,
        parentId: null,
        name: 'README.md',
        type: 'file',
        language: 'markdown',
        content: `# ${projectName}\n\nCreated in **WeCode** by ${ownerName}.\n\n- Edit \`src/index.html\` collaboratively in real time.\n- Click **Run** to inspect the live preview below.\n- Ask the AI Assistant to refine layouts or debug scripts.\n`,
        updatedAt: now,
        updatedBy: ownerName,
      },
    ];
  }

  if (language === 'python') {
    const appFolderId = makeId('node');
    return [
      {
        id: appFolderId,
        projectId,
        parentId: null,
        name: 'app',
        type: 'folder',
        updatedAt: now,
        updatedBy: ownerName,
      },
      {
        id: makeId('node'),
        projectId,
        parentId: appFolderId,
        name: 'main.py',
        type: 'file',
        language: 'python',
        content: `from dataclasses import dataclass
from typing import List


@dataclass
class Task:
    id: int
    title: str
    owner: str
    completed: bool = False


def summarize_tasks(tasks: List[Task]) -> dict:
    done = sum(1 for task in tasks if task.completed)
    return {
        "total": len(tasks),
        "completed": done,
        "remaining": len(tasks) - done,
    }


def main() -> None:
    sprint = [
        Task(1, "Configure collaborative room sync", "${ownerName}", True),
        Task(2, "Add mention notification triggers", "Team", False),
        Task(3, "Review edge-case unit tests", "Team", False),
    ]
    print(f"${projectName} summary:", summarize_tasks(sprint))


if __name__ == "__main__":
    main()
`,
        updatedAt: now,
        updatedBy: ownerName,
      },
      {
        id: makeId('node'),
        projectId,
        parentId: null,
        name: 'config.json',
        type: 'file',
        language: 'json',
        content: JSON.stringify(
          {
            project: projectName,
            language: 'python',
            collaboration: { crdt: 'yjs', presence: true },
          },
          null,
          2,
        ),
        updatedAt: now,
        updatedBy: ownerName,
      },
      {
        id: makeId('node'),
        projectId,
        parentId: null,
        name: 'README.md',
        type: 'file',
        language: 'markdown',
        content: `# ${projectName}\n\nPython collaborative workspace managed in WeCode.\n\nUse **Run** for static syntax checks, and use the **AI Assistant** panel for explanations, optimizations, and execution walkthroughs.\n`,
        updatedAt: now,
        updatedBy: ownerName,
      },
    ];
  }

  if (language === 'java') {
    const srcFolderId = makeId('node');
    return [
      {
        id: srcFolderId,
        projectId,
        parentId: null,
        name: 'src',
        type: 'folder',
        updatedAt: now,
        updatedBy: ownerName,
      },
      {
        id: makeId('node'),
        projectId,
        parentId: srcFolderId,
        name: 'Main.java',
        type: 'file',
        language: 'java',
        content: `import java.util.List;

public class Main {
    record Task(String title, boolean done) {}

    public static void main(String[] args) {
        List<Task> tasks = List.of(
            new Task("Initialize WeCode room", true),
            new Task("Invite collaborators", true),
            new Task("Ship feature branch", false)
        );

        long completed = tasks.stream().filter(Task::done).count();
        System.out.println("${projectName}: " + completed + "/" + tasks.size() + " tasks complete");
    }
}
`,
        updatedAt: now,
        updatedBy: ownerName,
      },
      {
        id: makeId('node'),
        projectId,
        parentId: null,
        name: 'README.md',
        type: 'file',
        language: 'markdown',
        content: `# ${projectName}\n\nJava collaborative workspace in WeCode.\n\nEdit \`src/Main.java\` with teammates, run static syntax validation, or ask the AI Assistant to refactor and write JUnit tests.\n`,
        updatedAt: now,
        updatedBy: ownerName,
      },
    ];
  }

  // Default: TypeScript / JavaScript rich full collaborative starter
  const srcFolderId = makeId('node');
  const utilsFolderId = makeId('node');
  const isJs = language === 'javascript';
  const ext = isJs ? 'js' : 'ts';

  return [
    {
      id: srcFolderId,
      projectId,
      parentId: null,
      name: 'src',
      type: 'folder',
      updatedAt: now,
      updatedBy: ownerName,
    },
    {
      id: utilsFolderId,
      projectId,
      parentId: srcFolderId,
      name: 'utils',
      type: 'folder',
      updatedAt: now,
      updatedBy: ownerName,
    },
    {
      id: makeId('node'),
      projectId,
      parentId: srcFolderId,
      name: `index.${ext}`,
      type: 'file',
      language: isJs ? 'javascript' : 'typescript',
      content: isJs
        ? `// ${projectName} — Collaborative Sandbox Entry Point
function computeSprintMetrics(tasks) {
  const completed = tasks.filter((t) => t.status === 'done');
  const totalPoints = tasks.reduce((sum, t) => sum + t.points, 0);
  const donePoints = completed.reduce((sum, t) => sum + t.points, 0);

  return {
    totalTasks: tasks.length,
    completedTasks: completed.length,
    completionRate: totalPoints > 0 ? Math.round((donePoints / totalPoints) * 100) + '%' : '0%',
    remainingPoints: totalPoints - donePoints,
  };
}

const sprintTasks = [
  { id: 1, title: 'Set up Yjs collaborative editor', points: 5, status: 'done' },
  { id: 2, title: 'Wire event-driven notifications', points: 8, status: 'done' },
  { id: 3, title: 'Add isolated code runner', points: 5, status: 'in_progress' },
  { id: 4, title: 'Polish keyboard shortcuts', points: 3, status: 'todo' },
];

const report = computeSprintMetrics(sprintTasks);
console.log('${projectName} Report:', JSON.stringify(report, null, 2));
report;
`
        : `// ${projectName} — Collaborative TypeScript Entry Point
interface SprintTask {
  id: number;
  title: string;
  points: number;
  status: 'todo' | 'in_progress' | 'done';
}

interface SprintReport {
  totalTasks: number;
  completedTasks: number;
  completionRate: string;
  remainingPoints: number;
}

function computeSprintMetrics(tasks: SprintTask[]): SprintReport {
  const completed = tasks.filter((t) => t.status === 'done');
  const totalPoints = tasks.reduce((sum, t) => sum + t.points, 0);
  const donePoints = completed.reduce((sum, t) => sum + t.points, 0);

  return {
    totalTasks: tasks.length,
    completedTasks: completed.length,
    completionRate: totalPoints > 0 ? \`\${Math.round((donePoints / totalPoints) * 100)}%\` : '0%',
    remainingPoints: totalPoints - donePoints,
  };
}

const sprintTasks: SprintTask[] = [
  { id: 1, title: 'Set up Yjs collaborative editor', points: 5, status: 'done' },
  { id: 2, title: 'Wire event-driven notifications', points: 8, status: 'done' },
  { id: 3, title: 'Add isolated code runner', points: 5, status: 'in_progress' },
  { id: 4, title: 'Polish keyboard shortcuts', points: 3, status: 'todo' },
];

const report = computeSprintMetrics(sprintTasks);
console.log('${projectName} Report:');
console.log(JSON.stringify(report, null, 2));
`,
      updatedAt: now,
      updatedBy: ownerName,
    },
    {
      id: makeId('node'),
      projectId,
      parentId: utilsFolderId,
      name: `algorithms.${ext}`,
      type: 'file',
      language: isJs ? 'javascript' : 'typescript',
      content: isJs
        ? `// Collaborative algorithm scratchpad
function groupBy(items, getKey) {
  return items.reduce((acc, item) => {
    const key = getKey(item);
    if (!acc[key]) acc[key] = [];
    acc[key].push(item);
    return acc;
  }, {});
}

const events = [
  { topic: 'room.invitations', actor: 'Maya' },
  { topic: 'chat.mentions', actor: 'Devon' },
  { topic: 'room.invitations', actor: 'Lin' },
];

console.log('Grouped events:', groupBy(events, (e) => e.topic));
`
        : `// Collaborative algorithm scratchpad
function groupBy<T, K extends string | number>(items: T[], getKey: (item: T) => K): Record<K, T[]> {
  return items.reduce((acc, item) => {
    const key = getKey(item);
    if (!acc[key]) acc[key] = [];
    acc[key].push(item);
    return acc;
  }, {} as Record<K, T[]>);
}

const events = [
  { topic: 'room.invitations', actor: 'Maya' },
  { topic: 'chat.mentions', actor: 'Devon' },
  { topic: 'room.invitations', actor: 'Lin' },
];

console.log('Grouped events:', JSON.stringify(groupBy(events, (e) => e.topic), null, 2));
`,
      updatedAt: now,
      updatedBy: ownerName,
    },
    {
      id: makeId('node'),
      projectId,
      parentId: null,
      name: 'preview.html',
      type: 'file',
      language: 'html',
      content: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${projectName} Preview</title>
  <style>
    body {
      margin: 0;
      min-height: 100vh;
      font-family: system-ui, -apple-system, sans-serif;
      background: #0d1117;
      color: #e6edf3;
      display: grid;
      place-items: center;
    }
    .panel {
      border: 1px solid #2b3445;
      background: #151b26;
      border-radius: 10px;
      padding: 24px 28px;
      max-width: 420px;
    }
    h2 { margin: 0 0 8px; font-size: 18px; }
    p { margin: 0 0 16px; color: #9aa5b5; font-size: 14px; line-height: 1.5; }
    button {
      background: #3b82f6;
      color: #fff;
      border: 0;
      border-radius: 6px;
      padding: 8px 14px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
  </style>
</head>
<body>
  <div class="panel">
    <h2>${projectName}</h2>
    <p>Edit this file and press Run to render a live sandboxed preview right inside WeCode.</p>
    <button onclick="this.textContent = 'Clicked at ' + new Date().toLocaleTimeString()">Test interaction</button>
  </div>
</body>
</html>
`,
      updatedAt: now,
      updatedBy: ownerName,
    },
    {
      id: makeId('node'),
      projectId,
      parentId: null,
      name: 'package.json',
      type: 'file',
      language: 'json',
      content: JSON.stringify(
        {
          name: projectName.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'wecode-project',
          version: '1.0.0',
          private: true,
          scripts: {
            run: `node src/index.${ext}`,
          },
        },
        null,
        2,
      ),
      updatedAt: now,
      updatedBy: ownerName,
    },
    {
      id: makeId('node'),
      projectId,
      parentId: null,
      name: 'README.md',
      type: 'file',
      language: 'markdown',
      content: `# ${projectName}

Welcome to your collaborative **WeCode** workspace.

## What you can do here
- **Real-time editing**: Share this room link to collaborate concurrently via Yjs CRDT synchronization and live cursor tracking.
- **Run code**: Click **Run** to execute JavaScript/TypeScript inside an isolated sandbox, preview HTML, or validate JSON and Markdown.
- **AI Assistant**: Highlight code or open the Assistant tab to generate, explain, debug, or optimize your active file.
- **Room Chat & Mentions**: Tag teammates with \`@username\` to send real-time notifications.
`,
      updatedAt: now,
      updatedBy: ownerName,
    },
  ];
}
