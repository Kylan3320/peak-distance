/* The same film and cue IDs drive the feed, bookmarks and conversation citations. */
(() => {
  const moon = {
    ...window.peakLesson,
    poster: 'media/moon-cover.jpg',
    media: 'media/reading-the-moon.mp4',
  };
  const aurora = {
    id: 'aurora',
    title: 'A Curtain of Light',
    chinese: '极光为什么会发绿？',
    duration: 14.791,
    poster: 'media/aurora-cover.jpg',
    media: 'media/aurora.mp4',
    cues: [
      [0, 'A green curtain hangs above the trees.', '一道绿色光幕悬在树林上方。'],
      [3.324, 'The northern lights begin high in the atmosphere.', '北极光产生在高层大气中。'],
      [7.088, 'Fast particles collide with atoms of oxygen.', '快速运动的粒子与氧原子碰撞。'],
      [11.002, 'Those atoms release light as they lose energy.', '这些原子失去能量时会发出光。'],
    ],
    explanations: [
      'curtain 原指窗帘，这里形容极光像一道垂下的帘幕。hangs above 表示“悬在……上方”。',
      'the northern lights 是北极光的常用说法。high in the atmosphere 描述它产生的位置。',
      'collide with 表示“与……碰撞”。动作的发起者是粒子，被碰到的是氧原子。',
      'Those atoms 承接上一句的氧原子。as they lose energy 表示“当它们失去能量时”。',
    ],
    words: {
      green: ['adj.', '绿色的'],
      curtain: ['n.', '帘幕', '/ˈkɜːrtən/'],
      hangs: ['v.', '悬挂'],
      above: ['prep.', '在……上方'],
      trees: ['n.', '树木'],
      northern: ['adj.', '北方的'],
      lights: ['n.', '光'],
      begin: ['v.', '开始'],
      high: ['adv.', '在高处'],
      in: ['prep.', '在……内'],
      atmosphere: ['n.', '大气层', '/ˈætməsfɪr/'],
      fast: ['adj.', '快速的'],
      particles: ['n.', '粒子'],
      collide: ['v.', '碰撞', '/kəˈlaɪd/'],
      with: ['prep.', '与'],
      atoms: ['n.', '原子'],
      oxygen: ['n.', '氧'],
      those: ['det.', '那些'],
      release: ['v.', '释放'],
      light: ['n.', '光'],
      they: ['pron.', '它们'],
      lose: ['v.', '失去'],
      energy: ['n.', '能量'],
    },
  };
  const saturn = {
    id: 'saturn',
    title: 'Inside the Rings',
    chinese: '土星环看起来像一整块，近看呢？',
    duration: 14.686,
    poster: 'media/saturn-cover.jpg',
    media: 'media/saturn.mp4',
    cues: [
      [0, 'From far away, the rings look solid.', '从远处看，这些光环像是实心的。'],
      [3.824, 'Look closer and the picture changes.', '再靠近些看，景象就不同了。'],
      [7.153, 'Countless pieces of ice orbit Saturn.', '无数冰块绕着土星运行。'],
      [10.732, 'The inner rings move faster than the outer rings.', '内侧的环比外侧的环运动得更快。'],
    ],
    explanations: [
      'from far away 表示观察的位置。look 在这里是系动词，后接形容词 solid，意思是“看起来是实心的”。',
      'Look closer 是祈使句。接上 and the picture changes，意思是“再仔细看，就会看到不同的景象”。',
      'orbit 在这里是动词，后面直接接被环绕的天体 Saturn。主语是复数 pieces，因此用原形。',
      'inner 和 outer 对应内侧和外侧。faster than 是比较结构，比的是两处冰块的运动速度。',
    ],
    words: {
      far: ['adv.', '远'],
      away: ['adv.', '离开，在远处'],
      rings: ['n.', '环'],
      solid: ['adj.', '实心的', '/ˈsɑːlɪd/'],
      closer: ['adv.', '更近地'],
      and: ['conj.', '而且'],
      picture: ['n.', '景象'],
      changes: ['v.', '发生变化'],
      countless: ['adj.', '无数的'],
      pieces: ['n.', '块，碎片'],
      ice: ['n.', '冰'],
      orbit: ['v.', '绕……运行', '/ˈɔːrbɪt/'],
      saturn: ['n.', '土星'],
      inner: ['adj.', '内侧的'],
      move: ['v.', '移动'],
      faster: ['adv.', '更快地'],
      than: ['conj.', '比'],
      outer: ['adj.', '外侧的'],
    },
  };
  for (const film of [aurora, saturn]) {
    for (const word of film.cues.flatMap(([, en]) => en.toLowerCase().match(/[a-z]+/g))) {
      if (!film.words[word]) film.words[word] = moon.words[word];
    }
  }
  const films = [moon, aurora, saturn];
  const find = (id) => films.find((film) => film.id === id);
  const key = 'peak-distance:cinema-book:v1';
  let memory;
  function save(book) {
    memory = book;
    try {
      localStorage.setItem(key, JSON.stringify(book));
      return true;
    } catch {
      return false;
    }
  }
  function read() {
    let legacy = {};
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      if (saved) return saved;
      legacy = JSON.parse(localStorage.getItem('peak-distance:moon-demo:v1')) || {};
    } catch (error) {
      console.warn('无法读取本地生词本', error);
    }
    if (!memory)
      save({
        [moon.id]: [
          ...new Set([
            ...(Array.isArray(legacy.marks) ? legacy.marks : []),
            '1|stretch',
            '2|lava',
            '1|',
          ]),
        ],
        aurora: ['0|curtain', '2|collide', '2|'],
        saturn: ['2|orbit', '3|'],
      });
    return memory;
  }
  const getMarks = (film) => {
    const marks = read()[film.id];
    return Array.isArray(marks)
      ? marks.filter((mark) => {
          const [i, word] = String(mark).split('|');
          return film.cues[i] && (word === '' || Object.hasOwn(film.words, word));
        })
      : [];
  };
  function setMarks(film, marks) {
    return save({ ...read(), [film.id]: [...marks] });
  }
  function points() {
    return (
      read().points ?? [
        {
          id: 'aurora-collide',
          title: 'collide with 的搭配',
          text: aurora.explanations[2],
          filmId: aurora.id,
          i: 2,
        },
        {
          id: 'saturn-look',
          title: 'look 后面为什么接形容词？',
          text: saturn.explanations[0],
          filmId: saturn.id,
          i: 0,
        },
      ]
    );
  }
  function togglePoint(point) {
    const existing = points();
    const next = existing.some((p) => p.id === point.id)
      ? existing.filter((p) => p.id !== point.id)
      : [point, ...existing];
    return save({ ...read(), points: next });
  }
  window.cinemaCatalog = { films, find, getMarks, setMarks, points, togglePoint };
  window.peakLesson =
    find(new URLSearchParams(location.hash.slice(1)).get('video')) ||
    find(new URL(location.href).searchParams.get('film')) ||
    moon;
})();
