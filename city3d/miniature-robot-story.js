// An illustrative example set in the model city; no live services or policy claims.
const story = {
  24: {
    section: 'City guide · RAG', title: 'A robot looks up the pond in the city guide',
    notes: 'This fictional example uses the visible miniature city. The requested constraint is to avoid the tram tracks. In this RAG example, document lookup supplies evidence about the pond. It does not verify an actual walking route.',
    stages: [
      {
        label: 'The visitor asks for directions',
        caption: '“Where can I find the pond without crossing the tram tracks?” The robot separates the destination from the route constraint.',
        tool: '01 / REQUEST', position: [19.4, .15, 21],
      },
      {
        label: 'RAG retrieves the city guide',
        caption: 'A fixed search step retrieves the Parkside entry. The guide identifies the pond in the park; the entry says where it is, but does not verify a walking route.',
        tool: '02 / GUIDE LOOKUP', position: [19.4, .15, 16],
      },
      {
        label: 'RAG answers from that evidence',
        caption: 'The robot can cite the Parkside entry and point to the pond. It should say that it has not checked whether the walk crosses the tracks.',
        tool: '03 / GROUNDED ANSWER', position: [19.4, .15, 10.9],
      },
    ],
  },
  28: {
    section: 'City guide · Agentic RAG', title: 'The same robot checks a route before answering',
    notes: 'Contrast this with the fixed lookup. In this fictional example an agent chooses a map lookup and a route check. The displayed route is authored on the model. The check can be illustrated from the geometry: the tram runs along x = -15, while the showcased path stays east of it. This is a teaching example, not a live route service.',
    stages: [
      {
        label: 'The agent chooses what to check',
        caption: 'The guide answered “where,” but not “how.” The agent chooses the city map to locate Parkside and a route checker to test the visitor’s constraint.',
        tool: '04 / SELECT TOOLS', position: [19.4, .15, 5],
      },
      {
        label: 'The route is tested against the map',
        caption: 'The route stays on the east side of the city, while the tram line is farther west. The agent checks that the path never crosses the track, rather than assuming it from the park listing.',
        tool: '05 / VERIFY ROUTE', position: [19.4, .16, -6],
      },
      {
        label: 'The robot reaches Parkside',
        caption: 'The answer names the pond, cites the city guide, and gives the checked route. The extra work was choosing a tool and verifying the condition before replying.',
        tool: '06 / EXPLAIN THE RESULT', position: [24.4, .19, -15.8],
        via: [[19.55, .13, -10.55], [20.6, .17, -15.8]],
      },
    ],
  },
};

const headings = [
  '', 'Give the model evidence', 'Retrieve, add context, answer',
  'What training data misses', 'Choose trusted sources', 'From sources to answer',
  'Knowledge outside the model', 'What goes into a knowledge base',
  'Split documents into passages', 'Represent meaning with embeddings',
  'Store embeddings for search', 'Start with the user’s question',
  'Turn the question into a vector', 'Measure what matches',
  'Bring back the closest passages', 'Search by meaning',
  'Put the evidence in the prompt', 'Pair the question with evidence',
  'Generate an answer from both', 'Make the evidence traceable',
  'The RAG pipeline', 'Update knowledge without retraining',
  'Show readers the source', 'Set the boundaries for retrieval',
  '', 'Traditional RAG follows a fixed path', 'How an agent works',
  'Let an agent choose where to look', '', 'The whole system', 'Sources',
];

const sections = {
  'The Case': 'Introduction', 'The Archive': 'Knowledge base', 'The Search': 'Retrieval',
  'The File': 'Context & answers', 'The Verdict': 'Why it helps',
  'The Investigator': 'Agentic RAG', 'The Record': 'Recap',
};

export function withRobotExample(slides) {
  return slides.map((slide) => {
    const chapter = story[slide.n];
    if (!chapter) return {
      ...slide, title: headings[slide.n] || slide.title, section: sections[slide.section] || slide.section,
      body: slide.n === 1 ? [
        'Retrieval-Augmented Generation (RAG) gives a language model outside evidence before it answers.',
        'A separate knowledge base lets it draw on information specific to a topic or an organization.',
      ] : slide.body,
    };
    return { ...slide, section: chapter.section, title: chapter.title,
      subtitle: 'Illustrative city example', body: [], notes: chapter.notes, steps: chapter.stages,
      demo: undefined };
  });
}

export function isRobotChapter(number) {
  return Boolean(story[number]);
}

export function robotStage(stop) {
  return story[stop.slide]?.stages[stop.step];
}
