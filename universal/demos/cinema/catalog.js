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
  // English cue starts follow the original films; offsets put shared links on the full film clock.
  const featured = [
    {
      id: 'sintel',
      title: 'Sintel',
      chinese: 'Sintel · 寻找同伴',
      channel: 'Blender',
      youtubeId: 'eRsGyueVLvQ',
      offset: 129.4,
      duration: 16,
      audioCues: [1],
      cues: [
        [0, 'What brings you to the land of the gatekeepers?', '是什么让你来到守门人的领地？'],
        [5.6, 'I’m searching for someone.', '我在找一个人。'],
        [8.6, 'Someone very dear? A kindred spirit?', '一个很亲近的人？一个知己？'],
        [14, 'A dragon.', '一条龙。'],
      ],
      explanations: [
        'What brings you to …? 用来询问来意。',
        'search for 表示寻找，后面接要找的人或事物。',
        'a kindred spirit 指志趣相投的人。',
        'A dragon 回答前面的问题，说明正在寻找谁。',
      ],
      words: {
        what: ['pron.', '什么'],
        brings: ['v.', '带来'],
        you: ['pron.', '你'],
        to: ['prep.', '到'],
        the: ['art.', '这，那个'],
        land: ['n.', '领地'],
        of: ['prep.', '……的'],
        gatekeepers: ['n.', '守门人'],
        'i’m': ['', '我是'],
        searching: ['v.', '寻找'],
        for: ['prep.', '为，向'],
        someone: ['pron.', '某个人'],
        very: ['adv.', '很'],
        dear: ['adj.', '亲近的'],
        a: ['art.', '一个'],
        kindred: ['adj.', '志趣相投的'],
        spirit: ['n.', '精神，心灵'],
        dragon: ['n.', '龙'],
      },
    },
    {
      id: 'tears-of-steel',
      title: 'Tears of Steel',
      chinese: 'Tears of Steel · 各自的梦想',
      channel: 'Blender',
      youtubeId: 'R6MlUcmOul8',
      offset: 25,
      duration: 11,
      audioCues: [],
      cues: [
        [0, 'Look, Celia, we have to follow our passions.', '听我说，西莉亚，我们得追随自己的热爱。'],
        [
          2,
          'You have your robotics, and I just want to be awesome in space.',
          '你喜欢机器人，而我只想在太空里大显身手。',
        ],
        [
          5.8,
          'Why don’t you just admit that you’re freaked out by my robot hand?',
          '你为什么不承认你害怕我的机械手呢？',
        ],
        [9.5, 'I’m not freaked out by— it’s…', '我才没吓到，我只是……'],
      ],
      explanations: [
        'follow our passions 指追求各自热爱的事。',
        'robotics 表示机器人学。in space 在这里指在太空中。',
        'be freaked out by … 表示被某事吓到。',
        '说话人正要否认自己感到害怕，却中途停住了。',
      ],
      words: {
        look: ['v.', '听我说，看'],
        celia: ['n.', '西莉亚（人名）'],
        we: ['pron.', '我们'],
        have: ['v.', '有'],
        to: ['prep.', '向，到'],
        follow: ['v.', '追随'],
        our: ['det.', '我们的'],
        passions: ['n.', '热爱的事'],
        you: ['pron.', '你'],
        your: ['det.', '你的'],
        robotics: ['n.', '机器人学'],
        and: ['conj.', '和'],
        i: ['pron.', '我'],
        just: ['adv.', '只是'],
        want: ['v.', '想要'],
        be: ['v.', '成为'],
        awesome: ['adj.', '了不起的'],
        in: ['prep.', '在……里'],
        space: ['n.', '太空'],
        why: ['adv.', '为什么'],
        'don’t': ['', '不'],
        admit: ['v.', '承认'],
        that: ['conj.', '引出宾语从句'],
        'you’re': ['', '你是'],
        freaked: ['v.', '受到惊吓'],
        out: ['adv.', '向外'],
        by: ['prep.', '被'],
        my: ['det.', '我的'],
        robot: ['n.', '机器人'],
        hand: ['n.', '手'],
        'i’m': ['', '我是'],
        not: ['adv.', '不'],
        'it’s': ['', '它是'],
      },
    },
    {
      id: 'elephants-dream',
      title: 'Elephants Dream',
      chinese: 'Elephants Dream · 你还好吗？',
      channel: 'Blender',
      youtubeId: 'TLkA0RELQ1g',
      offset: 46.56,
      duration: 14.56,
      audioCues: [],
      cues: [
        [0, 'Are you hurt?', '你受伤了吗？'],
        [5.43, 'I don’t think so. You?', '我想没有。你呢？'],
        [8.6, 'I’m OK.', '我没事。'],
        [10.55, 'Get up. Emo, it’s not safe here.', '起来。埃莫，这里不安全。'],
      ],
      explanations: [
        'hurt 在这里指身体受伤。',
        'I don’t think so 用来给出委婉的否定回答。',
        'I’m OK 是报平安的常见说法。',
        'Get up 表示起身。safe here 指这里是安全的。',
      ],
      words: {
        are: ['v.', '是'],
        you: ['pron.', '你'],
        hurt: ['adj.', '受伤的'],
        i: ['pron.', '我'],
        'don’t': ['', '不'],
        think: ['v.', '认为'],
        so: ['adv.', '这样'],
        'i’m': ['', '我是'],
        ok: ['adj.', '没事的'],
        get: ['v.', '变得，起身'],
        up: ['adv.', '向上'],
        emo: ['n.', '埃莫（人名）'],
        'it’s': ['', '它是'],
        not: ['adv.', '不'],
        safe: ['adj.', '安全的'],
        here: ['adv.', '这里'],
      },
    },
  ];
  for (const film of featured) {
    film.poster = 'media/' + film.id + '-cover.jpg';
    film.media = 'media/' + film.id + '.mp4';
  }
  const films = [moon, aurora, saturn, ...featured];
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
      if (saved) {
        // The earlier notebook displayed these points implicitly until its first point edit.
        if (!Object.hasOwn(saved, 'points')) {
          saved.points = [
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
          ];
          save(saved);
        }
        return saved;
      }
      legacy = JSON.parse(localStorage.getItem('peak-distance:moon-demo:v1')) || {};
    } catch (error) {
      console.warn('无法读取本地生词本', error);
    }
    if (!memory) save({ [moon.id]: Array.isArray(legacy.marks) ? legacy.marks : [], points: [] });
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
    return read().points ?? [];
  }
  function togglePoint(point) {
    const existing = points();
    const next = existing.some((p) => p.id === point.id)
      ? existing.filter((p) => p.id !== point.id)
      : [point, ...existing];
    return save({ ...read(), points: next });
  }
  function shareUrl(film, seconds) {
    if (!film.youtubeId) return null;
    return (
      'https://www.youtube.com/watch?v=' +
      film.youtubeId +
      '&t=' +
      Math.floor(film.offset + seconds) +
      's'
    );
  }
  window.cinemaCatalog = { films, featured, find, getMarks, setMarks, points, togglePoint, shareUrl };
  window.peakLesson =
    find(new URLSearchParams(location.hash.slice(1)).get('video')) ||
    find(new URL(location.href).searchParams.get('film')) ||
    featured[0];
})();
