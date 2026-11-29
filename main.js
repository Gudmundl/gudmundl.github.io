// gudmundls.no: a tiny terminal. No dependencies.

(() => {
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ------------------------------------------------------------------
   * Terminal
   * ------------------------------------------------------------------ */
  const term = document.getElementById('term');
  if (!term) return;

  const out = document.getElementById('term-out');
  const form = document.getElementById('term-form');
  const input = document.getElementById('term-in');
  const toggle = document.getElementById('term-toggle');
  const GITHUB = 'https://github.com/Gudmundl';
  const INSTAGRAM = 'https://www.instagram.com/gudmund_ls/';
  const history = [];
  let historyIndex = 0;
  let greeted = false;

  function print(text, cls) {
    const p = document.createElement('p');
    if (cls) p.className = cls;
    p.textContent = text;
    out.appendChild(p);
    out.scrollTop = out.scrollHeight;
  }

  function printLink(label, href, note) {
    const p = document.createElement('p');
    const a = document.createElement('a');
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = label;
    p.appendChild(a);
    if (note) {
      const s = document.createElement('span');
      s.className = 'dim';
      s.textContent = '  ' + note;
      p.appendChild(s);
    }
    out.appendChild(p);
    out.scrollTop = out.scrollHeight;
  }

  const files = {
    'about.txt': [
      "hi, i'm gudmund lønning staupe.",
      'informatics msc student at the university of oslo (prosa),',
      'researching multi-agent strategic learning with llms.',
      'k1 sprint kayaker, aiming for la 2028.',
    ].join('\n'),
    'results.txt': [
      'club     tysvær kano og kajakklubb',
      'winner   norgescupen 2025, overall',
      'gold     nordic championships 2025, k4 500 m',
      'podium   norwegian championships, k1 1000 m',
      'focus    u23 world championships · la 2028',
      'medals   34 of them, tucked away somewhere in here',
    ].join('\n'),
    'stack.txt': [
      'llms     local inference (ollama · gemma 4), nb-whisper, structured output, langchain, playwright',
      'rag      langchain + chromadb + azure ai search · faiss + spacy · inverted indexes from scratch',
      'backend  python (fastapi, uv, httpx, numpy) · java (spring boot)',
      'frontend typescript, react, tanstack query · highcharts, uplot · webgl shaders',
      'data     postgresql, sqlite, garmin fit time series',
      'cloud    azure, google cloud · dhis2, garmin connect',
      'systems  c, linux, docker, git',
    ].join('\n'),
    'secret.txt': null,
    // Easter egg: hidden from plain `ls` and from `help`. Found with `ls -a`.
    '.medals': [
      '34 championship medals · 10 🥇 · 15 🥈 · 9 🥉',
      '',
      '2026',
      '  🥈 K4 200 m   norwegian championships, team boats',
      '',
      '2025',
      '  🥇 K4 500 m   nordic championships',
      '  🥉 K2 1000 m  nordic championships',
      '  🥉 K1 1000 m  nordic championships',
      '  🥈 K2 200 m   norwegian championships, team boats',
      '',
      '2024',
      '  🥉 K4 500 m   nordic championships',
      '  🥉 K2 500 m   norwegian championships, team boats',
      '  🥉 K1 1000 m  norwegian championships',
      '',
      '2023',
      '  🥉 K4 1000 m  nordic championships',
      '  🥉 K4 200 m   norwegian championships, team boats',
      '',
      '2022',
      '  🥈 K1 21 km   nordic marathon championships',
      '  🥇 K4 200 m   norwegian championships, team boats',
      '  🥇 K2 500 m   norwegian championships, team boats',
      '  🥇 K4 1000 m  norwegian championships, team boats',
      '  🥇 K2 1000 m  norwegian championships, team boats',
      '  🥈 K2 200 m   norwegian championships, team boats',
      '  🥈 K4 500 m   norwegian championships, team boats',
      '  🥈 K2 5000 m  norwegian championships, team boats',
      '  🥉 K1 1000 m  norwegian championships',
      '  🥉 K1 5000 m  norwegian championships',
      '  🥈 K1 21 km   norwegian marathon championships',
      '',
      '2021',
      '  🥇 K4 1000 m  norwegian championships, team boats',
      '  🥈 K4 200 m   norwegian championships, team boats',
      '  🥈 K4 500 m   norwegian championships, team boats',
      '',
      '2020',
      '  🥈 K1 200 m   norwegian championships, team boats',
      '  🥈 K1 500 m   norwegian championships, team boats',
      '  🥇 K4 200 m   norwegian championships',
      '  🥇 K4 500 m   norwegian championships',
      '  🥈 K2 200 m   norwegian championships',
      '  🥈 K2 500 m   norwegian championships',
      '  🥈 K1 3500 m  norwegian short-course marathon championships',
      '  🥈 K1 11 km   norwegian marathon championships',
      '',
      '2019',
      '  🥇 K4 200 m   norwegian championships',
      '  🥇 K4 500 m   norwegian championships',
    ].join('\n'),
  };

  const visible = (name) => !name.startsWith('.');

  function goTo(id, focus) {
    closeTerm();
    const el = document.getElementById(id);
    el.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth' });
    if (focus) setTimeout(() => focus.focus({ preventScroll: true }), 500);
  }

  async function listProjects() {
    print('fetching public repos…', 'dim');
    try {
      const res = await fetch('https://api.github.com/users/Gudmundl/repos?sort=updated&per_page=30');
      if (!res.ok) throw new Error(res.status);
      const repos = (await res.json()).filter(
        (r) => !r.fork && !/^gudmundl(\.github\.io)?$/i.test(r.name)
      );
      if (!repos.length) print("nothing public yet. 'cat about.txt' for what i'm working on.");
      else repos.forEach((r) => printLink(r.name, r.html_url, r.description || ''));
    } catch {
      print("couldn't reach github right now.", 'err');
    }
  }

  const commands = {
    help() {
      print([
        'available commands:',
        '  whoami      who is this',
        '  ls          list files',
        '  cat <file>  print a file',
        '  projects    public projects on github',
        '  paddle      jump in the k2 with me',
        '  contact     how to reach me',
        '  github      open my github',
        '  instagram   open my instagram',
        '  date        what time is it',
        '  echo <txt>  say something',
        '  clear       clear the screen',
        '  exit        close the terminal',
      ].join('\n'));
    },
    whoami() { print('gudmund lønning staupe. informatics msc at uio, k1 sprint kayaker.'); },
    ls(args) {
      const all = args.some((a) => /^-\w*a/.test(a));
      print(Object.keys(files).filter((f) => all || visible(f)).join('    '));
    },
    cat(args) {
      const name = args[0];
      if (!name) return print('usage: cat <file>', 'err');
      if (!(name in files)) return print(`cat: ${name}: no such file`, 'err');
      if (name === 'secret.txt') return print("the secret is matching the stroke in front of you. type 'paddle'.", 'ok');
      if (name === '.medals') return commands.medals();
      print(files[name]);
    },
    projects: listProjects,
    // Hidden commands (not in `help`).
    medals() {
      print('🏆 you found the trophy cabinet.', 'ok');
      print(files['.medals']);
    },
    trophies() { commands.medals(); },
    paddle() { goTo('game', document.getElementById('game-canvas')); },
    race() { commands.paddle(); },
    contact() {
      printLink('instagram.com/gudmund_ls', INSTAGRAM);
      printLink('github.com/Gudmundl', GITHUB);
    },
    github() {
      print('opening ' + GITHUB + ' …', 'dim');
      window.open(GITHUB, '_blank', 'noopener');
    },
    instagram() {
      print('opening ' + INSTAGRAM + ' …', 'dim');
      window.open(INSTAGRAM, '_blank', 'noopener');
    },
    date() { print(new Date().toString()); },
    echo(args) { print(args.join(' ')); },
    clear() { out.textContent = ''; },
    exit() { closeTerm(); },
    sudo() { print('guest is not in the sudoers file. this incident will be reported to the coach.', 'err'); },
    rm(args) {
      if (args.join(' ').includes('-rf')) print('capsize attempt detected. the boat stays upright.', 'ok');
      else print('rm: permission denied', 'err');
    },
    hi() { print('hello there 👋'); },
    hello() { commands.hi(); },
    vim() { print("you're trapped now. (type 'exit' to escape. unlike real vim.)", 'dim'); },
    coffee() { print('☕ brewing… error 418: i\'m a teapot', 'ok'); },
    swim() { print('wrong sport. try \'paddle\'.', 'dim'); },
  };

  function run(line) {
    const trimmed = line.trim();
    print(trimmed, 'cmd');
    if (!trimmed) return;
    history.push(trimmed);
    historyIndex = history.length;
    const [name, ...args] = trimmed.split(/\s+/);
    const cmd = Object.hasOwn(commands, name.toLowerCase()) && commands[name.toLowerCase()];
    if (cmd) cmd(args);
    else print(`command not found: ${name}. try 'help'.`, 'err');
  }

  function openTerm() {
    term.hidden = false;
    toggle.hidden = true;
    if (!greeted) {
      greeted = true;
      print("welcome to gudmundls.no. type 'help' to see what you can do.", 'dim');
    }
    input.focus();
  }

  function closeTerm() {
    if (term.hidden) return;
    term.hidden = true;
    toggle.hidden = false;
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    run(input.value);
    input.value = '';
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp' && historyIndex > 0) {
      input.value = history[--historyIndex];
      e.preventDefault();
    } else if (e.key === 'ArrowDown') {
      historyIndex = Math.min(history.length, historyIndex + 1);
      input.value = history[historyIndex] || '';
      e.preventDefault();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const partial = input.value.toLowerCase();
      const match = Object.keys(commands).find((c) => partial && c.startsWith(partial));
      if (match) input.value = match;
    }
  });

  document.querySelectorAll('[data-open-term]').forEach((el) => el.addEventListener('click', openTerm));
  document.getElementById('term-close').addEventListener('click', () => { closeTerm(); toggle.focus(); });

  document.addEventListener('keydown', (e) => {
    const typing = e.target.closest('input, textarea');
    if (e.key === 'Escape' && !term.hidden) {
      closeTerm();
      toggle.focus();
    } else if ((e.key === '`' || e.key === '§') && !typing) {
      e.preventDefault();
      term.hidden ? openTerm() : closeTerm();
    }
  });
})();
