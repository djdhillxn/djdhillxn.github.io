(function () {
  'use strict';

  const CATEGORICAL_ANSWERS = new Set(['yes', 'no', 'noanswer']);

  function officialNormalize(value) {
    return String(value || '')
      .toLowerCase()
      .replace(/[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/g, '')
      .replace(/\b(a|an|the)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function relaxedNormalize(value) {
    return officialNormalize(value)
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  function tokenOverlap(left, right) {
    const leftTokens = left.split(' ').filter(Boolean);
    const rightTokens = right.split(' ').filter(Boolean);
    const counts = new Map();
    rightTokens.forEach((token) => counts.set(token, (counts.get(token) || 0) + 1));

    let common = 0;
    leftTokens.forEach((token) => {
      const available = counts.get(token) || 0;
      if (available > 0) {
        common += 1;
        counts.set(token, available - 1);
      }
    });

    const precision = leftTokens.length ? common / leftTokens.length : 0;
    const recall = rightTokens.length ? common / rightTokens.length : 0;
    const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
    const containment = Math.min(leftTokens.length, rightTokens.length)
      ? common / Math.min(leftTokens.length, rightTokens.length)
      : 0;
    return { f1, containment };
  }

  function editSimilarity(left, right) {
    if (left === right) return 1;
    if (!left.length || !right.length) return 0;

    let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
    for (let row = 1; row <= left.length; row += 1) {
      const current = [row];
      for (let column = 1; column <= right.length; column += 1) {
        const substitution = previous[column - 1] + (left[row - 1] === right[column - 1] ? 0 : 1);
        current[column] = Math.min(
          previous[column] + 1,
          current[column - 1] + 1,
          substitution
        );
      }
      previous = current;
    }
    return 1 - previous[right.length] / Math.max(left.length, right.length);
  }

  function gradeHumanAnswer(answer, gold) {
    const officialAnswer = officialNormalize(answer);
    const officialGold = officialNormalize(gold);
    if (!officialAnswer) {
      return { kind: 'incorrect', label: 'No answer entered', detail: '' };
    }
    if (officialAnswer === officialGold) {
      return { kind: 'exact', label: 'Exact after official normalization', detail: '' };
    }

    if (CATEGORICAL_ANSWERS.has(officialAnswer) || CATEGORICAL_ANSWERS.has(officialGold)) {
      return { kind: 'incorrect', label: 'Different categorical answer', detail: '' };
    }

    const relaxedAnswer = relaxedNormalize(answer);
    const relaxedGold = relaxedNormalize(gold);
    const overlap = tokenOverlap(relaxedAnswer, relaxedGold);
    const similarity = editSimilarity(relaxedAnswer, relaxedGold);
    const close =
      relaxedAnswer === relaxedGold ||
      overlap.f1 >= 0.78 ||
      (overlap.containment === 1 && Math.abs(relaxedAnswer.split(' ').length - relaxedGold.split(' ').length) <= 1) ||
      (Math.max(relaxedAnswer.length, relaxedGold.length) >= 5 && similarity >= 0.82);

    if (close) {
      const bestScore = Math.max(overlap.f1, similarity);
      return {
        kind: 'close',
        label: 'Close enough — point awarded',
        detail: `${Math.round(bestScore * 100)}% relaxed similarity`,
      };
    }
    return { kind: 'incorrect', label: 'Different answer', detail: '' };
  }

  function asNumber(value) {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function formatExamplePercent(value) {
    const number = asNumber(value);
    return number === null ? 'n/a' : `${(number * 100).toFixed(1)}%`;
  }

  function titleCase(value) {
    const text = String(value || 'unknown').replace(/_/g, ' ');
    return text.replace(/\b\w/g, (letter) => letter.toUpperCase());
  }

  function createElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function readScore(record, compactKey, rawKey) {
    if (record.scores && record.scores[compactKey] !== undefined) {
      return record.scores[compactKey];
    }
    return record[rawKey];
  }

  function normalizeExample(record, index) {
    const steps = Array.isArray(record.steps)
      ? record.steps.map((step, stepIndex) => ({
          n: step.n ?? step.step ?? stepIndex + 1,
          thought: step.thought || '',
          action: step.action || '',
          type: step.type || step.action_type || '',
          observation: step.observation || '',
          observation_shortened: Boolean(step.observation_shortened),
        }))
      : [];

    return {
      id: String(record.id || record.idx || index),
      question: String(record.question || '').trim(),
      type: String(record.type || record.question_type || 'unknown').toLowerCase(),
      level: String(record.level || record.difficulty_level || 'unknown').toLowerCase(),
      gold_answer: String(record.gold_answer ?? record.ground_truth ?? ''),
      agent_answer: String(record.agent_answer ?? record.predicted_answer ?? record.pred_answer ?? 'No Answer'),
      scores: {
        answer_em: readScore(record, 'answer_em', 'exact_match'),
        answer_f1: record.scores?.answer_f1 ?? record.answer_f1 ?? record.f1,
        supporting_fact_em: readScore(record, 'supporting_fact_em', 'supporting_fact_em'),
        supporting_fact_f1: readScore(record, 'supporting_fact_f1', 'supporting_fact_f1'),
        joint_em: readScore(record, 'joint_em', 'joint_em'),
        joint_f1: readScore(record, 'joint_f1', 'joint_f1'),
      },
      tool_steps: Number(record.tool_steps ?? record.step_count ?? 0),
      visited_pages: Array.isArray(record.visited_pages) ? record.visited_pages : [],
      agent_supporting_facts:
        record.agent_supporting_facts || record.predicted_supporting_facts || [],
      steps,
    };
  }

  function normalizePayload(payload) {
    const rawExamples = Array.isArray(payload)
      ? payload
      : payload.examples || payload.trajectories || payload.records || [];
    const examples = rawExamples
      .map(normalizeExample)
      .filter((example) => example.question && example.gold_answer);
    const metadata = Array.isArray(payload) ? {} : payload.metadata || {};
    const rawMetrics = Array.isArray(payload)
      ? {}
      : payload.metrics || metadata.metrics_summary?.overall || metadata.metrics || {};
    return {
      demo: Boolean(!Array.isArray(payload) && payload.demo),
      metrics: rawMetrics,
      source: Array.isArray(payload) ? {} : payload.source || {},
      examples,
    };
  }

  function summarizeExamples(examples) {
    const keys = [
      'answer_em',
      'answer_f1',
      'supporting_fact_em',
      'supporting_fact_f1',
      'joint_em',
      'joint_f1',
    ];
    const metrics = { count: examples.length };
    keys.forEach((key) => {
      const values = examples
        .map((example) => asNumber(example.scores[key]))
        .filter((value) => value !== null);
      metrics[key] = values.length
        ? values.reduce((total, value) => total + value, 0) / values.length
        : null;
    });
    return metrics;
  }

  async function loadQuizPayload(response, onProgress) {
    if (!response.body || typeof response.body.getReader !== 'function') {
      return normalizePayload(await response.json());
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const examples = [];
    const objectParts = [];
    const recordParts = [];
    let mode = null;
    let collecting = false;
    let depth = 0;
    let inString = false;
    let escaped = false;

    function appendRecord(rawRecord) {
      const example = normalizeExample(rawRecord, examples.length);
      if (example.question && example.gold_answer) examples.push(example);
      if (examples.length && examples.length % 250 === 0 && onProgress) {
        onProgress(examples.length);
      }
    }

    function consume(text) {
      let offset = 0;
      if (mode === null) {
        const firstContent = text.search(/\S/);
        if (firstContent === -1) return;
        if (text[firstContent] === '[') {
          mode = 'array';
          offset = firstContent + 1;
        } else if (text[firstContent] === '{') {
          mode = 'object';
          objectParts.push(text.slice(firstContent));
          return;
        } else {
          throw new Error('Trajectory artifact must contain a JSON array or object.');
        }
      } else if (mode === 'object') {
        objectParts.push(text);
        return;
      }

      let segmentStart = collecting ? offset : -1;
      for (let index = offset; index < text.length; index += 1) {
        const character = text[index];
        if (!collecting) {
          if (character === '{') {
            collecting = true;
            depth = 1;
            inString = false;
            escaped = false;
            segmentStart = index;
          }
          continue;
        }

        if (inString) {
          if (escaped) {
            escaped = false;
          } else if (character === '\\') {
            escaped = true;
          } else if (character === '"') {
            inString = false;
          }
          continue;
        }

        if (character === '"') {
          inString = true;
        } else if (character === '{') {
          depth += 1;
        } else if (character === '}') {
          depth -= 1;
          if (depth === 0) {
            recordParts.push(text.slice(segmentStart, index + 1));
            appendRecord(JSON.parse(recordParts.join('')));
            recordParts.length = 0;
            collecting = false;
            segmentStart = -1;
          }
        }
      }

      if (collecting && segmentStart >= 0) {
        recordParts.push(text.slice(segmentStart));
      }
    }

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      consume(decoder.decode(value, { stream: true }));
    }
    consume(decoder.decode());

    if (mode === 'object') {
      return normalizePayload(JSON.parse(objectParts.join('')));
    }
    if (collecting || depth !== 0) {
      throw new Error('Trajectory artifact ended inside a JSON record.');
    }
    return {
      demo: false,
      metrics: summarizeExamples(examples),
      source: {},
      examples,
    };
  }

  function formatFacts(facts) {
    if (!Array.isArray(facts) || facts.length === 0) return 'None predicted';
    return facts
      .filter((fact) => Array.isArray(fact) && fact.length === 2)
      .map((fact) => `${fact[0]} · sentence ${fact[1]}`)
      .join('  •  ') || 'None predicted';
  }

  class HotpotQuiz {
    constructor(root) {
      this.root = root;
      this.sourceUrl = root.dataset.sourceUrl;
      this.examples = [];
      this.filtered = [];
      this.position = 0;
      this.history = [];
      this.historyCursor = -1;
      this.randomize = true;
      this.current = null;
      this.demo = false;
      this.metrics = {};

      this.dataStatus = root.querySelector('[data-hotpot-data-status]');
      this.filter = root.querySelector('[data-hotpot-filter]');
      this.positionLabel = root.querySelector('[data-hotpot-position]');
      this.questionTags = root.querySelector('[data-hotpot-question-tags]');
      this.question = root.querySelector('[data-hotpot-question]');
      this.form = root.querySelector('[data-hotpot-form]');
      this.input = root.querySelector('[data-hotpot-answer]');
      this.submitButton = root.querySelector('[data-hotpot-submit]');
      this.nextButton = root.querySelector('[data-hotpot-next]');
      this.previousButton = root.querySelector('[data-hotpot-previous]');
      this.randomizeButton = root.querySelector('[data-hotpot-randomize]');
      this.randomizeState = root.querySelector('[data-hotpot-randomize-state]');
      this.result = root.querySelector('[data-hotpot-result]');
      this.verdict = root.querySelector('[data-hotpot-verdict]');
      this.verdictNote = root.querySelector('[data-hotpot-verdict-note]');
      this.userAnswer = root.querySelector('[data-hotpot-user-answer]');
      this.userGrade = root.querySelector('[data-hotpot-user-grade]');
      this.agentAnswer = root.querySelector('[data-hotpot-agent-answer]');
      this.agentGrade = root.querySelector('[data-hotpot-agent-grade]');
      this.goldAnswer = root.querySelector('[data-hotpot-gold-answer]');
      this.exampleMetrics = root.querySelector('[data-hotpot-example-metrics]');
      this.trace = root.querySelector('[data-hotpot-trace]');
      this.traceDetails = this.trace.querySelector('details');
      this.traceSummary = root.querySelector('[data-hotpot-trace-summary]');
      this.visitedPages = root.querySelector('[data-hotpot-visited-pages]');
      this.supportingFacts = root.querySelector('[data-hotpot-supporting-facts]');
      this.steps = root.querySelector('[data-hotpot-steps]');
    }

    async init() {
      try {
        const response = await fetch(this.sourceUrl, { cache: 'no-store' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const normalized = await loadQuizPayload(response, (count) => {
          if (this.dataStatus) {
            this.dataStatus.textContent = `${count.toLocaleString()} ReAct trajectories prepared…`;
          }
        });
        if (!normalized.examples.length) throw new Error('No quiz examples were found.');

        this.examples = normalized.examples;
        this.demo = normalized.demo;
        this.metrics = normalized.metrics;
        this.bindEvents();
        this.applyFilter('all');

        this.filter.disabled = false;
        this.input.disabled = false;
        this.submitButton.disabled = false;
        this.nextButton.disabled = false;
        this.randomizeButton.disabled = false;
        if (this.dataStatus) {
          this.dataStatus.classList.toggle('is-demo', this.demo);
          this.dataStatus.textContent = this.demo
            ? `Demo mode · ${this.examples.length} interface fixtures loaded · final 7,405-question evaluation is still in progress`
            : `${this.metrics.count || this.examples.length} FullWiki validation trajectories loaded`;
        }
      } catch (error) {
        if (this.dataStatus) {
          this.dataStatus.classList.add('is-error');
          this.dataStatus.textContent = `Could not load the quiz data: ${error.message}`;
        }
        this.question.textContent = 'The evaluation artifact is unavailable.';
      }
    }

    bindEvents() {
      this.form.addEventListener('submit', (event) => {
        event.preventDefault();
        this.checkAnswer();
      });
      this.nextButton.addEventListener('click', () => this.nextQuestion());
      this.previousButton.addEventListener('click', () => this.previousQuestion());
      this.randomizeButton.addEventListener('click', () => this.toggleRandomize());
      this.filter.addEventListener('change', () => this.applyFilter(this.filter.value));
    }

    applyFilter(filterValue) {
      this.filtered = this.examples.filter(
        (example) => filterValue === 'all' || example.type === filterValue
      );
      if (!this.filtered.length) {
        if (this.dataStatus) {
          this.dataStatus.classList.add('is-error');
          this.dataStatus.textContent = `No ${filterValue} questions are available in this artifact.`;
        }
        this.filter.value = 'all';
        this.filtered = this.examples.slice();
      }
      this.position = this.randomPosition();
      this.history = [this.position];
      this.historyCursor = 0;
      this.renderQuestion();
    }

    nextQuestion() {
      if (!this.filtered.length) return;
      const nextPosition = this.randomize
        ? this.randomPosition(this.position)
        : (this.position + 1) % this.filtered.length;

      this.history = this.history.slice(0, this.historyCursor + 1);
      this.history.push(nextPosition);
      this.historyCursor += 1;
      this.position = nextPosition;
      this.renderQuestion();
    }

    previousQuestion() {
      if (this.historyCursor <= 0) return;
      this.historyCursor -= 1;
      this.position = this.history[this.historyCursor];
      this.renderQuestion();
    }

    randomPosition(exclude = null) {
      if (this.filtered.length < 2) return 0;
      let position = exclude;
      while (position === exclude) {
        position = Math.floor(Math.random() * this.filtered.length);
      }
      return position;
    }

    toggleRandomize() {
      this.randomize = !this.randomize;
      this.updateNavigation();
    }

    updateNavigation() {
      this.previousButton.disabled = this.historyCursor <= 0;
      this.randomizeButton.setAttribute('aria-pressed', String(this.randomize));
      this.randomizeButton.classList.toggle('is-active', this.randomize);
      this.randomizeState.textContent = this.randomize ? 'On' : 'Off';
    }

    renderQuestion() {
      this.current = this.filtered[this.position];
      if (!this.current) return;

      this.positionLabel.textContent = `${this.position + 1} of ${this.filtered.length}`;
      this.question.textContent = this.current.question;
      this.questionTags.replaceChildren(
        createElement('span', '', titleCase(this.current.type)),
        createElement('span', '', titleCase(this.current.level))
      );
      this.input.value = '';
      this.input.disabled = false;
      this.submitButton.disabled = false;
      this.submitButton.textContent = 'Check answer';
      this.nextButton.textContent = 'New question';
      this.updateNavigation();
      this.result.hidden = true;
      this.trace.hidden = true;
      this.traceDetails.open = false;
      this.root.classList.remove('is-both-correct', 'is-human-correct', 'is-agent-correct', 'is-neither-correct');
    }

    agentIsCorrect(example) {
      if (typeof example.scores.answer_em === 'boolean') return example.scores.answer_em;
      return officialNormalize(example.agent_answer) === officialNormalize(example.gold_answer);
    }

    checkAnswer() {
      if (!this.current) return;

      const rawInput = this.input.value.trim();
      const isEmpty = !rawInput;
      const human = gradeHumanAnswer(rawInput, this.current.gold_answer);
      const humanCorrect = human.kind !== 'incorrect';
      const agentCorrect = this.agentIsCorrect(this.current);
      const outcome = humanCorrect && agentCorrect
        ? 'both'
        : humanCorrect
          ? 'human'
          : agentCorrect
            ? 'agent'
            : 'neither';

      const messages = {
        both: ['You got it right — so did the AI.', 'A perfectly synchronized evidence hop.'],
        human: ['We still have hope for humanity.', 'You found the answer that the agent missed.'],
        agent: [
          isEmpty ? 'Round skipped — checking full answers.' : 'The machine takes this round.',
          isEmpty ? 'You didn\'t type anything! Open the trajectory to see where the AI found the bridge.' : 'Open the trajectory to see where it found the bridge.'
        ],
        neither: [
          isEmpty ? 'Round skipped — checking full answers.' : 'A humbling draw. Wikipedia wins this round.',
          isEmpty ? 'You didn\'t type anything, and the agent missed it as well.' : 'The gold answer eluded both contestants.'
        ],
      };
      const [headline, note] = messages[outcome];
      this.verdict.textContent = human.kind === 'close'
        ? 'Close enough — we’re giving you the point.'
        : headline;
      this.verdictNote.textContent = human.kind === 'close' ? `${headline} ${note}` : note;
      this.userAnswer.textContent = rawInput || '(No answer entered)';
      this.userGrade.textContent = isEmpty
        ? 'You didn\'t type anything'
        : (human.detail ? `${human.label} · ${human.detail}` : human.label);
      this.agentAnswer.textContent = this.current.agent_answer;
      this.agentGrade.textContent = agentCorrect ? 'Official answer EM ✓' : 'Official answer EM ✕';
      this.goldAnswer.textContent = this.current.gold_answer;

      this.root.classList.add(`is-${outcome}-correct`);
      this.input.disabled = true;
      this.submitButton.disabled = true;
      this.submitButton.textContent = 'Answer checked';
      this.nextButton.textContent = 'New question';
      this.renderExampleMetrics();
      this.renderTrace();
      this.result.hidden = false;
      this.trace.hidden = false;
      this.result.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    renderExampleMetrics() {
      const scores = this.current.scores;
      const chips = [
        ['Answer F1', formatExamplePercent(scores.answer_f1)],
        ['Support F1', formatExamplePercent(scores.supporting_fact_f1)],
        ['Joint F1', formatExamplePercent(scores.joint_f1)],
        ['Recorded turns', String(this.current.steps.length)],
      ];

      this.exampleMetrics.replaceChildren();
      chips.forEach(([label, value]) => {
        const chip = createElement('span', 'hotpot-score-chip');
        chip.append(createElement('strong', '', `${label}:`), document.createTextNode(` ${value}`));
        this.exampleMetrics.appendChild(chip);
      });
    }

    renderTrace() {
      const example = this.current;
      const shortened = example.steps.some((step) => step.observation_shortened);
      this.traceSummary.textContent = `${example.steps.length} recorded turns${shortened ? ' · observations excerpted' : ''}`;
      this.visitedPages.textContent = example.visited_pages.length
        ? example.visited_pages.join(' → ')
        : 'No pages recorded';
      this.supportingFacts.textContent = formatFacts(example.agent_supporting_facts);
      this.steps.replaceChildren();

      if (!example.steps.length) {
        this.steps.appendChild(
          createElement('p', 'hotpot-empty-trace', 'No trajectory steps were stored for this example.')
        );
        return;
      }

      const pre = createElement('pre', 'hotpot-chatml');

      example.steps.forEach((step, index) => {
        if (index > 0) {
          pre.appendChild(document.createTextNode('\n\n'));
        }

        if (step.thought && step.thought.trim()) {
          const openThought = createElement('span', 'hotpot-chatml-tag hotpot-tag-thought', '<thought>');
          const closeThought = createElement('span', 'hotpot-chatml-tag hotpot-tag-thought', '</thought>');
          pre.append(openThought, document.createTextNode(`\n${step.thought.trim()}\n`), closeThought);
        }

        if (step.action && step.action.trim()) {
          if (step.thought && step.thought.trim()) {
            pre.appendChild(document.createTextNode('\n'));
          }
          const openAction = createElement('span', 'hotpot-chatml-tag hotpot-tag-action', '<action>');
          const closeAction = createElement('span', 'hotpot-chatml-tag hotpot-tag-action', '</action>');
          pre.append(openAction, document.createTextNode(`\n${step.action.trim()}\n`), closeAction);
        }

        if (step.observation && step.observation.trim()) {
          if ((step.thought && step.thought.trim()) || (step.action && step.action.trim())) {
            pre.appendChild(document.createTextNode('\n'));
          }
          const openObs = createElement('span', 'hotpot-chatml-tag hotpot-tag-observation', '<observation>');
          const closeObs = createElement('span', 'hotpot-chatml-tag hotpot-tag-observation', '</observation>');
          pre.append(openObs, document.createTextNode(`\n${step.observation.trim()}\n`), closeObs);
        }
      });

      this.steps.appendChild(pre);
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('[data-hotpot-quiz]').forEach((root) => {
      new HotpotQuiz(root).init();
    });
  });
})();
