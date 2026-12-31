import type { PublicPlace } from './types.js';

type Park = Omit<PublicPlace, 'resolution' | 'source'> & {
  item: `Q${number}`;
  revision: number;
};

const commonAliases = ['Disneyland', 'ディズニーランド', '디즈니랜드'];

const parks: readonly Park[] = [
  {
    item: 'Q843997', revision: 2588393781, id: 'tokyo-disneyland', label: 'Tokyo Disneyland',
    names: { ja: '東京ディズニーランド', ko: '도쿄 디즈니랜드' },
    aliases: [...commonAliases, 'Disneyland Tokio', 'Disneyland Tóquio', '東京迪士尼樂園'],
    locality: 'Urayasu, Chiba',
    localityAliases: [
      'Urayasu', 'Chiba', 'Tokyo', 'Tokio', 'Tóquio', '東京', '浦安', '浦安市', '千葉', '千葉県', '千葉県浦安市',
      '도쿄', '우라야스', '지바', '치바', '지바현 우라야스시',
    ],
    country: 'JP', zone: 'Asia/Tokyo', lat: 35.632777777778, lon: 139.88055555556,
  },
  {
    item: 'Q181185', revision: 2562300098, id: 'anaheim-disneyland', label: 'Disneyland (California)',
    names: {
      ja: 'ディズニーランド（カリフォルニア）', ko: '디즈니랜드 (캘리포니아)',
      de: 'Disneyland (Kalifornien)', pt: 'Disneyland (Califórnia)', fr: 'Disneyland (Californie)',
    },
    aliases: [...commonAliases, 'Disneyland Park', 'Disneyland Anaheim', 'Disneyland California', '加州迪士尼主題樂園'],
    locality: 'Anaheim, California',
    localityAliases: ['Anaheim', 'California', 'Californie', 'Califórnia', 'Kalifornien', 'アナハイム', 'カリフォルニア', '애너하임', '캘리포니아'],
    country: 'US', zone: 'America/Los_Angeles', lat: 33.809, lon: -117.919,
  },
  {
    item: 'Q2313567', revision: 2562308873, id: 'paris-disneyland', label: 'Disneyland Park (Paris)',
    names: {
      es: 'Disneyland Park (París)', fr: 'Parc Disneyland', pt: 'Disneyland Paris',
      ja: 'ディズニーランド・パリ', ko: '디즈니랜드 파리',
    },
    aliases: [...commonAliases, 'Disneyland Park', 'Disneyland Paris', 'Disneyland París', 'Disneyland de Paris',
      '파리 디즈니랜드', 'Euro Disneyland', '巴黎迪士尼樂園'],
    locality: 'Chessy, Île-de-France',
    localityAliases: ['Chessy', 'Île-de-France', 'Paris', 'París', 'Marne-la-Vallée', 'パリ', '파리'],
    country: 'FR', zone: 'Europe/Paris', lat: 48.872608, lon: 2.776747,
  },
  {
    item: 'Q605959', revision: 2588383691, id: 'hong-kong-disneyland', label: 'Hong Kong Disneyland',
    names: { ja: '香港ディズニーランド', ko: '홍콩 디즈니랜드' },
    aliases: [...commonAliases, 'Disneyland Hong Kong', '香港迪士尼樂園'],
    locality: 'Hong Kong', localityAliases: ['Lantau', 'Lantau Island', '香港', '홍콩'],
    country: 'HK', zone: 'Asia/Hong_Kong', lat: 22.313333333333, lon: 114.04333333333,
  },
  {
    item: 'Q865312', revision: 2573172037, id: 'shanghai-disneyland', label: 'Shanghai Disneyland Park',
    names: {
      es: 'Shanghai Disneyland', fr: 'Shanghai Disneyland', ja: '上海ディズニーランド', ko: '상하이 디즈니랜드',
    },
    aliases: [...commonAliases, 'Shanghai Disneyland', 'Disneyland Shanghai', 'Shanghái Disneyland', 'Shanghai Disneyland Park', '上海迪士尼乐园'],
    locality: 'Shanghai', localityAliases: ['Shanghái', 'Shanghaï', 'Xangai', 'Pudong', '上海', '상하이'],
    country: 'CN', zone: 'Asia/Shanghai', lat: 31.144, lon: 121.657,
  },
];

export const disneylandParks: readonly PublicPlace[] = parks.map(({ item, revision, ...place }) => ({
  ...place, resolution: 'exact', source: `Wikidata ${item}, revision ${revision} (CC0)`,
}));
