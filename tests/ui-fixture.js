// Browser preview fixture. This is test data, never part of the extension.
(() => {
  const real = new URL(location.href).searchParams.has('real');
  const storage = { local: {}, session: {} };
  const event = { addListener() {} };
  const fixtures = [
    ['Клавиатура Ajazz AK820 — купить', 'https://ajazz.com/products/ak820'],
    ['Жесткий диск 2 ТБ — OZON', 'https://ozon.ru/product/hdd'],
    ['Keyboard Ajazz — Google Search', 'https://google.com/search?q=Keyboard+Ajazz'],
    ['MIT CAD course — lecture notes', 'https://mit.edu/cad'],
    ['Личный кабинет студента — LMS', 'https://lms.example.edu/'],
    ['CAD tutorial for university — YouTube', 'https://youtube.com/watch?v=cad'],
  ];
  let tabs = fixtures.map(([title, url], index) => ({ id: index + 1, title, url, index, windowId: 1, pinned: false, groupId: -1 }));
  let groups = [];
  let nextId = 100;
  function updateIndexes() { tabs.forEach((tab, index) => { tab.index = index; }); groups = groups.filter(group => tabs.some(tab => tab.groupId === group.id)); }
  const area = name => ({
    get: async key => ({ [key]: structuredClone(storage[name][key]) }),
    set: async values => Object.assign(storage[name], structuredClone(values)),
    remove: async key => { delete storage[name][key]; },
  });
  globalThis.chrome = {
    windows: { getCurrent: async () => ({ id: 1 }) },
    storage: { local: area('local'), session: area('session') },
    tabs: {
      query: async () => structuredClone(tabs),
      group: async ({ tabIds, groupId }) => {
        const id = groupId ?? nextId++;
        if (!groups.some(g => g.id === id)) groups.push({ id, windowId: 1, title: '', color: 'grey', collapsed: false });
        const members = tabs.filter(tab => tabIds.includes(tab.id) || tab.groupId === id);
        const first = Math.min(...members.map(tab => tab.index));
        members.forEach(tab => { tab.groupId = id; });
        tabs = tabs.filter(tab => !members.includes(tab));
        tabs.splice(first, 0, ...members);
        updateIndexes();
        return id;
      },
      ungroup: async ids => { tabs.filter(tab => ids.includes(tab.id)).forEach(tab => { tab.groupId = -1; }); updateIndexes(); },
      move: async (id, { index }) => { const tab = tabs.find(tab => tab.id === id); tabs = tabs.filter(tab => tab.id !== id); tabs.splice(index, 0, tab); updateIndexes(); },
      onCreated: event, onRemoved: event, onUpdated: event, onAttached: event, onDetached: event,
    },
    tabGroups: { query: async () => structuredClone(groups), update: async (id, value) => Object.assign(groups.find(g => g.id === id), value) },
  };
  if (!real) {
    Object.defineProperty(navigator, 'gpu', { configurable: true, value: { requestAdapter: async () => ({ features: new Set(['shader-f16']) }) } });
    globalThis.Worker = class {
      postMessage() {
        this.timer = setTimeout(() => this.onmessage?.({ data: { type: 'result', groups: [
          { name: 'Покупки', tabIds: [0, 1, 2] }, { name: 'Учёба', tabIds: [3, 4, 5] },
        ], unassigned: [] } }), 150);
      }
      terminate() { clearTimeout(this.timer); }
    };
  }
})();
