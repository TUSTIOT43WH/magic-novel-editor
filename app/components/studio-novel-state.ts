'use client';

import { useEffect, useState } from 'react';
import { listNovelProjects, listNovelReadingJobs, listNovelRuns, NOVEL_READING_EVENT } from '../lib/novel-storage';
import { CONTINUATION_TASK_EVENT } from './novel-continuation';

type Snapshot = {
  projects: Awaited<ReturnType<typeof listNovelProjects>>;
  reading: Awaited<ReturnType<typeof listNovelReadingJobs>>;
  drafts: Awaited<ReturnType<typeof listNovelRuns>>;
};

export function useStudioNovelState() {
  const [snapshot, setSnapshot] = useState<Snapshot>({ projects: [], reading: [], drafts: [] });
  useEffect(() => {
    let alive = true;
    let request = 0;
    async function refresh() {
      const token = ++request;
      try {
        const [projects, reading] = await Promise.all([listNovelProjects(), listNovelReadingJobs()]);
        const drafts = (await Promise.all(projects.map((project) => listNovelRuns(project.id)))).flat();
        if (alive && token === request) setSnapshot({ projects, reading, drafts });
      } catch {}
    }
    void refresh();
    window.addEventListener(NOVEL_READING_EVENT, refresh);
    window.addEventListener(CONTINUATION_TASK_EVENT, refresh);
    return () => { alive = false; window.removeEventListener(NOVEL_READING_EVENT, refresh); window.removeEventListener(CONTINUATION_TASK_EVENT, refresh); };
  }, []);
  return snapshot;
}
