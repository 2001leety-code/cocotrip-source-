/**
 * Home V3 copy — ko / en / ja / zh (design update 2026-12-19, package 0b).
 *
 * Same rule as `../homeCopy.ts`: a local dictionary, not `src/i18n/locales/*.json`,
 * because the home tree is a lazy chunk and en.json is eager. Parity between the
 * four languages is locked by `tests/unit/home-v3-copy.test.ts`.
 *
 * Ground rules (see outputs/design-update-20261219/02-계획.md ch.6, 14, 15 and 03-기본값.md):
 *   - No prices, no currency, no phone numbers. Prices come from the code the live
 *     home already uses; phone and email come from `src/lib/contact.ts`.
 *   - `deco` / `titleLines` / `accent` are the big decorative titles (Italiana) and
 *     the handwritten accent (Mrs Saint Delafield). Both fonts are Latin-only, so
 *     these fields stay English in every language; the small heading above each
 *     one (`eyebrow`) and all body text are translated.
 *   - Tour names are NOT written here. They come from the tour data (`src/data/tours.ts`)
 *     and are put into `{tour}` slots with `fillV3`. Same for `{name}`, `{n}`, `{place}`,
 *     `{email}` and the credit slots.
 *   - Vehicle numbers match the charter wizard: Staria 6 or 7 (`vehiclePassengerCap`),
 *     Sprinter up to 15, bus quoted by party size (`BUS_INQUIRY_NOTE`).
 *   - English says "choose a ready-made private tour", never "join", and never "Featured".
 *
 * Groups are keyed by section so each later package imports only its own part.
 */
import type { HomeLang } from '../homeCopy';

export type HomeV3Lang = HomeLang;

interface PlaceLine { name: string; text: string }
interface DayLine { title: string; text: string }

interface MoodCard {
  /** Translated name — used for accessible names and the detail panel's tag line. */
  name: string;
  /** Big decorative title lines (English in every language). */
  deco: string[];
  blurb: string;
  /** Small line with the arrow under the blurb. */
  cta: string;
  alt: string;
}

export interface HomeV3Copy {
  /** Accessible names of landmarks. */
  aria: { intro: string; start: string };

  hero: {
    eyebrow: string;
    /** Decorative title, one string per line (English in every language). */
    titleLines: string[];
    /** Handwritten accent beside the title. Latin only, hidden from screen readers. */
    accent: string;
    /** Translated meaning of the title, read by screen readers instead of the English art. */
    titleAria: string;
    lead: string;
    planner: string;
    tours: string;
    charter: string;
    groupLead: string;
    groupLink: string;
    /** Accessible names of the film play / pause button. */
    video: { play: string; pause: string };
    creditsLink: string;
  };

  firstTour: { sectionAria: string; eyebrow: string; cta: string };

  idea: { eyebrow: string; body: string };

  moods: {
    eyebrow: string;
    titleLines: string[];
    intro: string;
    /** `{name}` = the mood's translated name. */
    openAria: string;
    items: { old: MoodCard; taste: MoodCard; sea: MoodCard };
  };

  routes: {
    eyebrow: string;
    titleLines: string[];
    accent: string;
    intro: string;
    items: {
      seoul: { badge: string; places: string; length: string; title: string; body: string; cta: string; alt: string };
      encore: { badge: string; places: string; length: string; title: string; body: string; cta: string; alt: string };
      busan: { badge: string; places: string; length: string; title: string; body: string; cta: string; alt: string };
    };
    /** `{tour}` = Busan day tour name from the tour data. */
    busanTour: { eyebrow: string; body: string; cta: string };
    /** Small cards (desktop only). Cards for real tours take their title from tour data. */
    small: {
      jeju: { kicker: string; title: string; alt: string };
      night: { kicker: string; alt: string };
      river: { kicker: string; title: string; alt: string };
      autumn: { kicker: string; title: string; alt: string };
      bukchon: { kicker: string; alt: string };
    };
  };

  /** Photos that stand beside text. Photos inside a link have no text of their own. */
  photoAlt: { seoul: string; encore: string; busan: string; car: string; old: string; taste: string; sea: string };

  ways: {
    eyebrow: string;
    titleLines: string[];
    intro: string;
    items: {
      planner: { kicker: string; title: string; body: string; cta: string; alt: string };
      tours: { kicker: string; title: string; body: string; cta: string; alt: string };
      charter: { kicker: string; title: string; body: string; cta: string; alt: string };
    };
  };

  experiences: {
    eyebrow: string;
    /** Small line above the decorative word (en: "The moments you" + "Remember"). */
    lead: string;
    deco: string[];
    items: {
      palaces: { label: string; alt: string };
      coast: { label: string; alt: string };
      food: { label: string; alt: string };
      night: { label: string; alt: string };
    };
  };

  drivers: {
    eyebrow: string;
    heading: string;
    body: string;
    vehicles: {
      staria: { name: string; text: string };
      sprinter: { name: string; text: string };
      bus: { name: string; text: string };
    };
    cta: string;
  };

  onRoad: { eyebrow: string; body: string };

  how: {
    eyebrow: string;
    titleLines: string[];
    steps: { title: string; body: string }[];
  };

  group: {
    eyebrow: string;
    heading: string;
    body: string;
    whatsappCta: string;
    /** `{email}` = the address from `src/lib/contact.ts`. */
    emailLink: string;
    emailSubject: string;
    /** Greetings pre-filled in the WhatsApp chat. */
    greeting: { group: string; concert: string; jeju: string };
  };

  plan: {
    groups: { eyebrow: string; deco: string[]; body: string; cta: string };
    start: { eyebrow: string; deco: string[]; body: string };
  };

  details: {
    /** `{name}` = the detail's translated name. */
    closeAria: string;
    /** `{place}` = place line of the mood. */
    moodTag: string;
    placesHeading: string;
    doHeading: string;
    dayByDayHeading: string;
    nextStep: string;
    exampleTag: string;
    /** `{n}` = day number. */
    dayLabel: string;
    /** `{tour}` = tour name from the tour data. */
    seeTour: string;
    moodPlace: { old: string; taste: string; sea: string };
    old: { intro: string; places: PlaceLine[]; does: string[]; plannerLink: string };
    taste: { intro: string; places: PlaceLine[]; does: string[]; cta: string; note: string };
    sea: { intro: string; places: PlaceLine[]; does: string[]; cta: string; whatsappLink: string };
    seoul: { intro: string; days: DayLine[]; cta: string; tourLink: string };
    busan: {
      intro: string;
      days: DayLine[];
      cta: string;
      charterLink: string;
      separate: { eyebrow: string; body: string; cta: string };
    };
  };

  credits: {
    heading: string;
    /** `{author}` `{title}` `{publisher}` `{source}` `{license}` — original names stay as written by the source. */
    moonrise: string;
    sourceLink: string;
    /** `{list}` = the other footage credits (kept in code, they are ids and names). */
    other: string;
    photosHeading: string;
    /** `{author}` `{license}` `{concert}` — names stay as written by the source. */
    photos: string;
  };
}

/** Fill `{slot}` markers in a template. Unknown slots are left as they are. */
export function fillV3(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

// Decorative titles — Latin-only fonts, so identical in every language (03-기본값.md #4).
const DECO = {
  hero: ['The road', 'is yours'],
  heroAccent: 'in Korea',
  moods: ['Choose', 'your mood'],
  oldSeoul: ['Old Seoul'],
  taste: ['Taste', '&', 'Table'],
  sea: ['Sea & Stone'],
  routes: ['Every route', 'began as'],
  routesAccent: 'a question',
  ways: ['Three ways', 'to start'],
  remember: ['Remember'],
  how: ['From idea', 'to road'],
  groups: ['Planning for a group?'],
  start: ['Plan your trip'],
};

export const HOME_V3_COPY: Record<HomeV3Lang, HomeV3Copy> = {
  en: {
    aria: { intro: 'Introduction', start: 'Start planning' },
    hero: {
      eyebrow: 'Private trips across Korea, planned around you',
      titleLines: DECO.hero,
      accent: DECO.heroAccent,
      titleAria: 'The road is yours in Korea',
      lead: 'Plan the days yourself, choose a ready-made private tour, or book a private car with a driver. Start wherever suits you.',
      planner: 'Trip planner',
      tours: 'Day tours',
      charter: 'Private car',
      groupLead: 'Travelling as a group?',
      groupLink: 'Send a group inquiry',
      video: { play: 'Play background video', pause: 'Pause background video' },
      creditsLink: 'Film credits',
    },
    firstTour: {
      sectionAria: 'Private day tour in Seoul',
      eyebrow: 'Private day tour · Seoul',
      cta: 'See the route',
    },
    idea: {
      eyebrow: 'The idea',
      body: 'Every CocoTrip trip starts with how you want to travel, not a list of stops. Tell us the pace, the people and the moments you care about, and we help you plan the roads and the timing.',
    },
    moods: {
      eyebrow: 'Where to begin',
      titleLines: DECO.moods,
      intro: 'You don’t need to know which cities yet. Open a mood to see the places, what you do there, and where to go next.',
      openAria: '{name}: see details',
      items: {
        old: {
          name: 'Old Seoul',
          deco: DECO.oldSeoul,
          blurb: 'Palaces, hanok lanes and the quiet before the city wakes.',
          cta: 'Seoul · palaces & hanok',
          alt: 'Children in hanbok in a palace courtyard in Seoul',
        },
        taste: {
          name: 'Taste & Table',
          deco: DECO.taste,
          blurb: 'Markets, long lunches, and dishes you only find by asking.',
          cta: 'Seoul & Busan · markets',
          alt: 'Bowls of bibimbap and side dishes from above',
        },
        sea: {
          name: 'Sea & Stone',
          deco: DECO.sea,
          blurb: 'Volcanic coasts, island roads, and nowhere you need to be.',
          cta: 'Jeju · coast & craters',
          alt: 'Basalt columns on the coast of Jeju Island',
        },
      },
    },
    routes: {
      eyebrow: 'Example routes',
      titleLines: DECO.routes,
      accent: DECO.routesAccent,
      intro: 'Two day-by-day examples to show how a trip can run, and one night we quote on request. These are examples, not fixed products.',
      items: {
        seoul: {
          badge: 'Example · Seoul',
          places: 'Seoul · Gyeongbokgung · Bukchon · Han River',
          length: '3 days',
          title: 'The First Look',
          body: 'First time in Korea and no idea where to begin. Palaces in the morning, hanok lanes before the crowds, markets for lunch and the river at night.',
          cta: 'See the 3-day example',
          alt: 'Three women in hanbok sitting at Gyeongbokgung Palace',
        },
        encore: {
          badge: 'Quote on request',
          places: 'Concert nights in Seoul',
          length: 'by inquiry',
          title: 'The Encore Night',
          body: 'Tickets in hand and a hotel far from the venue? Tell us the date, the venue, your hotel and how many of you, and we reply with a quote for that night.',
          cta: 'Ask for a concert-night quote',
          alt: 'Concert crowd holding up glowing light sticks',
        },
        busan: {
          badge: 'Example · Busan',
          places: 'Busan · Gamcheon · Haeundae · Haedong Yonggungsa',
          length: '2 days',
          title: 'The Family Coast',
          body: 'Two kids, one grandparent, and a coastline to see without rushing. Short drives, long lunches and a beach at the end of each day.',
          cta: 'See the 2-day example',
          alt: 'Colourful houses of Gamcheon Culture Village in Busan at dusk',
        },
      },
      busanTour: {
        eyebrow: 'A ready-made tour in Busan · separate from the example above',
        body: '{tour} — one private day with Gamcheon Culture Village, Jagalchi Market, Yongdusan Park, Gwangalli and Haeundae. What’s included and the price are on the tour page.',
        cta: 'View the Busan tour',
      },
      small: {
        jeju: { kicker: 'Jeju · mood', title: 'Jeju Sunrise Coast', alt: 'Sunrise over a small island off Jeju' },
        night: { kicker: 'Seoul · tour', alt: 'Neon-lit street in Seoul at night' },
        river: { kicker: 'Seoul · example', title: 'Han River Evenings', alt: 'Bench by the Han River in Seoul at sunset' },
        autumn: { kicker: 'Any region · planner', title: 'Plan an Autumn Route', alt: 'Traditional Korean hall among red autumn trees' },
        bukchon: { kicker: 'Seoul · tour', alt: 'Narrow hanok alley with stairs in Bukchon' },
      },
    },
    photoAlt: {
      seoul: 'Quiet street with tiled eaves and trees in Seoul',
      encore: 'Crowd in front of a brightly lit concert stage',
      busan: 'Colourful houses of Gamcheon Culture Village in Busan',
      car: 'Brown seats inside a Staria van',
      old: 'Lane between tiled-roof houses in Seoul at dusk',
      taste: 'Dakgalbi, spicy stir-fried chicken with vegetables',
      sea: 'Beach at Seongsan on Jeju',
    },
    ways: {
      eyebrow: 'How we travel',
      titleLines: DECO.ways,
      intro: 'Each one opens the matching page, where you see the details before you book.',
      items: {
        planner: {
          kicker: 'Plan it yourself',
          title: 'Trip planner',
          body: 'Answer a few questions about dates, cities, pace and diet, and get a day-by-day plan with routes between stops.',
          cta: 'Open the planner',
          alt: 'Hanok street in Bukchon, Seoul',
        },
        tours: {
          kicker: 'Ready-made days',
          title: 'Day tours',
          body: 'Private day tours in Seoul and other regions, each with its stops, timing and inclusions on its own page.',
          cta: 'Browse tours',
          alt: 'Heungnyemun gate at Gyeongbokgung Palace with visitors in hanbok',
        },
        charter: {
          kicker: 'Your own route',
          title: 'Private car',
          body: 'A private vehicle and driver for your own plan. Build the quote step by step on the charter page.',
          cta: 'Get a charter quote',
          alt: 'Car on a highway lined with cherry blossoms in Busan',
        },
      },
    },
    experiences: {
      eyebrow: 'Experiences',
      lead: 'The moments you',
      deco: DECO.remember,
      items: {
        palaces: { label: 'Palaces & Gardens', alt: 'Painted pavilion in the Secret Garden of Changdeokgung Palace' },
        coast: { label: 'Coast & Islands', alt: 'Haenyeo divers of Jeju resting by the sea' },
        food: { label: 'Food & Markets', alt: 'Bibimbap with side dishes' },
        night: { label: 'Seoul After Dark', alt: 'Seoul street corner at night with neon signs' },
      },
    },
    drivers: {
      eyebrow: 'Drivers & vehicles',
      heading: 'The difference is the person at the wheel.',
      body: 'A private vehicle and driver for your group, sized to your people and luggage. The charter page lists each vehicle before you choose.',
      vehicles: {
        staria: { name: 'Staria', text: 'up to 6 or 7 passengers, depending on the seat layout' },
        sprinter: { name: 'Sprinter van', text: 'up to 15 passengers' },
        bus: { name: 'Charter bus', text: 'larger groups, quoted by party size' },
      },
      cta: 'Compare vehicles',
    },
    onRoad: {
      eyebrow: 'On the road',
      body: 'Look out of the window. Someone else is watching the road, the parking and the clock.',
    },
    how: {
      eyebrow: 'How it works',
      titleLines: DECO.how,
      steps: [
        { title: 'Pick a starting point', body: 'Plan the days in the trip planner, choose a ready-made tour, or price a private car.' },
        { title: 'Shape the route', body: 'Tell us who is travelling and what matters to you. Questions go to us on WhatsApp or email.' },
        { title: 'Check, then book', body: 'Each booking page shows what’s included and its terms. Read them there before you pay.' },
        { title: 'Meet your driver', body: 'With a tour or a private car, your driver meets you at the agreed pickup point, and the day runs at your pace.' },
      ],
    },
    group: {
      eyebrow: 'Group inquiry',
      heading: 'Travelling with a larger group or planning for one?',
      body: 'Send the dates, the headcount and the places you have in mind. We reply with the vehicles and a quote for your group.',
      whatsappCta: 'Group inquiry on WhatsApp',
      emailLink: 'or email {email}',
      emailSubject: 'Group inquiry',
      greeting: {
        group: 'Hello CocoTrip, I’d like to ask about a group trip.',
        concert: 'Hello CocoTrip, I’d like a quote for a concert night.',
        jeju: 'Hello CocoTrip, I’m planning a trip to Jeju.',
      },
    },
    plan: {
      groups: {
        eyebrow: 'Groups',
        deco: DECO.groups,
        body: 'Send us the dates and headcount and we match the vehicles to the plan.',
        cta: 'Group inquiry',
      },
      start: {
        eyebrow: 'Ready when you are',
        deco: DECO.start,
        body: 'Pick the way that suits you.',
      },
    },
    details: {
      closeAria: 'Close {name}',
      moodTag: 'Mood · {place}',
      placesHeading: 'Places',
      doHeading: 'What you do',
      dayByDayHeading: 'Day by day',
      nextStep: 'Next step',
      exampleTag: 'Example itinerary · not a fixed product',
      dayLabel: 'Day {n}',
      seeTour: 'See the {tour}',
      moodPlace: { old: 'Seoul', taste: 'Seoul & Busan', sea: 'Jeju' },
      old: {
        intro: 'Royal palaces and hanok lanes in the middle of the city, best in the morning before the crowds.',
        places: [
          { name: 'Gyeongbokgung Palace', text: 'The largest of Seoul’s royal palaces, with wide courtyards and mountain views behind.' },
          { name: 'Bukchon Hanok Village', text: 'Lanes of traditional hanok houses between the palaces. People live here, so walk quietly.' },
          { name: 'Changdeokgung Palace', text: 'A palace set into the hills, with gardens and pavilions behind the main halls.' },
        ],
        does: [
          'Walk the palace courtyards in the morning light',
          'Wander the hanok lanes and stop for tea in Insadong or Ikseondong',
          'Dress in hanbok for photos around the palaces',
        ],
        plannerLink: 'or plan your own Seoul days in the trip planner',
      },
      taste: {
        intro: 'Plan the day around meals: a market lunch, a long table, and something you would not have ordered alone.',
        places: [
          { name: 'Gwangjang Market, Seoul', text: 'One of Seoul’s oldest markets, with food stalls under one long roof.' },
          { name: 'Jagalchi Market, Busan', text: 'Busan’s seafood market on the harbour.' },
          { name: 'Insadong & Ikseondong, Seoul', text: 'Small streets of restaurants and tea houses near the palaces.' },
        ],
        does: [
          'Graze through market stalls with a local snack in each hand',
          'Choose fish downstairs at Jagalchi and eat it upstairs',
          'Sit down to a full Korean table with many small side dishes',
        ],
        cta: 'Plan food stops in the trip planner',
        note: 'The planner can filter restaurants for Halal, Vegan or Vegetarian diets.',
      },
      sea: {
        intro: 'A volcanic island of black rock, crater hills and coast roads, made for slow days by the sea.',
        places: [
          { name: 'Jusangjeolli Cliffs', text: 'Hexagonal basalt columns where lava met the sea on the south coast.' },
          { name: 'Seongsan Ilchulbong', text: 'A crater peak on the east coast, climbed for the view over the island and sea.' },
          { name: 'Jeju’s coastal villages', text: 'Stone walls, small harbours, and the haenyeo, Jeju’s women divers.' },
        ],
        does: [
          'Walk the clifftop paths above the columns',
          'Climb a crater peak early for the light',
          'Drive the coast road with stops wherever the sea looks best',
        ],
        cta: 'Plan Jeju days in the trip planner',
        whatsappLink: 'or ask us about Jeju on WhatsApp',
      },
      seoul: {
        intro: 'Seoul in three days, for a first visit.',
        days: [
          { title: 'Palaces and hanok.', text: 'Gyeongbokgung Palace in the morning, then Bukchon Hanok Village. Lunch in Insadong, and an evening walk along Cheonggyecheon stream.' },
          { title: 'Markets and the view.', text: 'Changdeokgung Palace, lunch at Gwangjang Market, then up Namsan to N Seoul Tower for sunset, and Myeongdong after dark.' },
          { title: 'The river.', text: 'A slow morning in Seongsu’s cafés, then the afternoon and evening along the Han River.' },
        ],
        cta: 'Make your own version in the trip planner',
        tourLink: 'or choose the {tour} for one of the days',
      },
      busan: {
        intro: 'Busan in two unhurried days with children and grandparents.',
        days: [
          { title: 'Hills and harbour.', text: 'Gamcheon Culture Village early, lunch at Jagalchi Market, Yongdusan Park in the afternoon, and Gwangalli Beach as the bridge lights come on.' },
          { title: 'Temple and beach.', text: 'Haedong Yonggungsa, a temple on the rocks by the sea, then Haeundae Beach and a walk around Dongbaek Island.' },
        ],
        cta: 'Plan your Busan days in the trip planner',
        charterLink: 'or get a private car quote',
        separate: {
          eyebrow: 'Separate from this example',
          body: 'CocoTrip also runs the {tour}, a one-day private tour. Its stops, inclusions and price are on the tour page.',
          cta: 'View the {tour}',
        },
      },
    },
    credits: {
      heading: 'Film credits',
      moonrise: 'Opening film edited for CocoTrip. Seoul moonrise footage: {author}, 「{title}」, {publisher} ({source}), licensed under {license}; excerpted, resized, muted and faded.',
      sourceLink: 'source',
      other: 'Other footage: {list}.',
      photosHeading: 'Photo credits',
      photos: 'Seoul street photos: {author}, {license}, cropped. Concert photo: {concert}. Vehicle photos: CocoTrip.',
    },
  },

  ko: {
    aria: { intro: '소개', start: '여행 시작하기' },
    hero: {
      eyebrow: '나에게 맞춘 한국 프라이빗 여행',
      titleLines: DECO.hero,
      accent: DECO.heroAccent,
      titleAria: '한국의 길은 당신의 것',
      lead: '일정을 직접 짜거나, 준비된 프라이빗 투어를 고르거나, 기사 포함 전세차량을 예약하세요. 편한 곳에서 시작하면 됩니다.',
      planner: '여행 플래너',
      tours: '데이 투어',
      charter: '전세차량',
      groupLead: '단체 여행이신가요?',
      groupLink: '단체 문의 보내기',
      video: { play: '배경 영상 재생', pause: '배경 영상 일시정지' },
      creditsLink: '영상 출처',
    },
    firstTour: {
      sectionAria: '서울 프라이빗 데이 투어',
      eyebrow: '프라이빗 데이 투어 · 서울',
      cta: '코스 보기',
    },
    idea: {
      eyebrow: '코코트립의 생각',
      body: '코코트립의 여행은 가야 할 곳의 목록이 아니라, 어떻게 여행하고 싶은지에서 시작합니다. 여행 속도와 함께하는 사람, 마음에 남기고 싶은 순간을 알려 주세요. 이동 경로와 시간 배분은 저희가 함께 짜 드립니다.',
    },
    moods: {
      eyebrow: '어디서부터 시작할까요',
      titleLines: DECO.moods,
      intro: '아직 어느 도시로 갈지 몰라도 괜찮습니다. 분위기를 눌러 보면 어떤 장소가 있고, 무엇을 하고, 다음에 어디로 가면 좋을지 알 수 있어요.',
      openAria: '{name} 자세히 보기',
      items: {
        old: {
          name: '옛 서울',
          deco: DECO.oldSeoul,
          blurb: '궁궐과 한옥 골목, 도시가 깨어나기 전의 고요.',
          cta: '서울 · 궁궐과 한옥',
          alt: '서울 궁궐 마당에 서 있는 한복 입은 아이들',
        },
        taste: {
          name: '맛과 식탁',
          deco: DECO.taste,
          blurb: '시장 구경, 느긋한 점심, 물어봐야 만날 수 있는 음식.',
          cta: '서울·부산 · 시장',
          alt: '위에서 내려다본 비빔밥과 반찬',
        },
        sea: {
          name: '바다와 돌',
          deco: DECO.sea,
          blurb: '화산 해안과 섬의 길, 서둘러 갈 곳이 없는 시간.',
          cta: '제주 · 해안과 분화구',
          alt: '제주 해안의 현무암 기둥',
        },
      },
    },
    routes: {
      eyebrow: '예시 경로',
      titleLines: DECO.routes,
      accent: DECO.routesAccent,
      intro: '여행이 어떻게 흘러갈 수 있는지 보여 주는 일자별 예시 두 가지와, 요청하시면 견적을 드리는 하룻밤 하나입니다. 정해진 상품이 아니라 예시예요.',
      items: {
        seoul: {
          badge: '예시 · 서울',
          places: '서울 · 경복궁 · 북촌 · 한강',
          length: '3일',
          title: '처음 만나는 서울',
          body: '한국이 처음이라 어디서 시작할지 막막할 때. 아침에는 궁궐, 사람이 몰리기 전에는 한옥 골목, 점심은 시장에서, 밤에는 강가에서.',
          cta: '3일 예시 보기',
          alt: '경복궁에 앉아 있는 한복 차림의 세 여성',
        },
        encore: {
          badge: '요청 시 견적',
          places: '서울의 콘서트 날 밤',
          length: '문의로 진행',
          title: '앙코르의 밤',
          body: '공연 티켓은 있는데 숙소가 공연장에서 멀다면? 날짜, 공연장, 숙소, 인원을 알려 주시면 그날 밤 견적을 보내 드립니다.',
          cta: '공연 날 밤 견적 문의',
          alt: '불을 밝힌 응원봉을 들어 올린 콘서트 관객',
        },
        busan: {
          badge: '예시 · 부산',
          places: '부산 · 감천 · 해운대 · 해동용궁사',
          length: '2일',
          title: '가족과 함께하는 바닷길',
          body: '아이 둘과 조부모님 한 분, 그리고 서두르지 않고 둘러볼 해안선. 이동은 짧게, 점심은 느긋하게, 하루의 끝은 바닷가에서.',
          cta: '2일 예시 보기',
          alt: '해 질 녘 부산 감천문화마을의 알록달록한 집들',
        },
      },
      busanTour: {
        eyebrow: '부산의 준비된 투어 · 위 예시와는 별개입니다',
        body: '{tour} — 감천문화마을, 자갈치시장, 용두산공원, 광안리, 해운대를 하루에 둘러보는 프라이빗 투어입니다. 포함 사항과 가격은 투어 페이지에서 확인하세요.',
        cta: '부산 투어 보기',
      },
      small: {
        jeju: { kicker: '제주 · 분위기', title: '제주 일출 해안', alt: '제주 앞바다 작은 섬 위로 떠오르는 해' },
        night: { kicker: '서울 · 투어', alt: '밤에 네온사인이 켜진 서울의 거리' },
        river: { kicker: '서울 · 예시', title: '한강의 저녁', alt: '해 질 녘 서울 한강 옆 벤치' },
        autumn: { kicker: '어느 지역이든 · 플래너', title: '가을 여행 일정 짜기', alt: '붉게 물든 가을 나무 사이의 한국 전통 건물' },
        bukchon: { kicker: '서울 · 투어', alt: '북촌의 계단이 있는 좁은 한옥 골목' },
      },
    },
    photoAlt: {
      seoul: '기와 처마와 나무가 이어지는 서울의 조용한 거리',
      encore: '환하게 밝힌 공연 무대 앞의 관객들',
      busan: '부산 감천문화마을의 알록달록한 집들',
      car: '갈색 좌석이 있는 스타리아 실내',
      old: '해 질 무렵 기와집 사이로 난 서울의 골목',
      taste: '채소와 함께 매콤하게 볶은 닭갈비',
      sea: '제주 성산의 바닷가',
    },
    ways: {
      eyebrow: '여행하는 방법',
      titleLines: DECO.ways,
      intro: '각각 해당 페이지로 연결되며, 예약하기 전에 자세한 내용을 확인할 수 있습니다.',
      items: {
        planner: {
          kicker: '직접 짜기',
          title: '여행 플래너',
          body: '날짜, 도시, 여행 속도, 식이 조건 몇 가지에 답하면 장소 사이 이동 경로까지 담긴 일자별 일정을 받아 볼 수 있습니다.',
          cta: '플래너 열기',
          alt: '서울 북촌의 한옥 거리',
        },
        tours: {
          kicker: '준비된 하루',
          title: '데이 투어',
          body: '서울과 다른 지역의 프라이빗 데이 투어입니다. 방문지와 시간, 포함 사항은 각 투어 페이지에 있습니다.',
          cta: '투어 둘러보기',
          alt: '한복 차림의 방문객이 있는 경복궁 흥례문',
        },
        charter: {
          kicker: '나만의 경로',
          title: '전세차량',
          body: '내 일정에 맞춘 전용 차량과 기사. 전세차량 페이지에서 단계별로 견적을 만들어 보세요.',
          cta: '전세차량 견적 받기',
          alt: '부산의 벚꽃이 늘어선 도로를 달리는 자동차',
        },
      },
    },
    experiences: {
      eyebrow: '경험',
      lead: '오래 기억에 남을 순간',
      deco: DECO.remember,
      items: {
        palaces: { label: '궁궐과 정원', alt: '창덕궁 후원의 단청 정자' },
        coast: { label: '바다와 섬', alt: '바닷가에서 쉬고 있는 제주 해녀' },
        food: { label: '음식과 시장', alt: '반찬과 함께 차린 비빔밥' },
        night: { label: '해가 진 뒤의 서울', alt: '네온사인이 켜진 밤의 서울 길모퉁이' },
      },
    },
    drivers: {
      eyebrow: '기사와 차량',
      heading: '차이는 운전석에 앉은 사람에게서 납니다.',
      body: '일행과 짐의 규모에 맞춘 전용 차량과 기사. 고르기 전에 전세차량 페이지에서 차량별 정보를 확인할 수 있습니다.',
      vehicles: {
        staria: { name: '스타리아', text: '좌석 구성에 따라 최대 6~7명' },
        sprinter: { name: '스프린터', text: '최대 15명' },
        bus: { name: '전세버스', text: '더 큰 단체, 인원에 맞춰 견적' },
      },
      cta: '차량 비교하기',
    },
    onRoad: {
      eyebrow: '길 위에서',
      body: '창밖을 바라보세요. 도로와 주차, 시간은 다른 사람이 챙깁니다.',
    },
    how: {
      eyebrow: '이용 순서',
      titleLines: DECO.how,
      steps: [
        { title: '시작할 길 고르기', body: '여행 플래너로 일정을 짜거나, 준비된 투어를 고르거나, 전세차량 요금을 확인해 보세요.' },
        { title: '경로 다듬기', body: '누구와 함께 가는지, 무엇이 중요한지 알려 주세요. 궁금한 점은 WhatsApp이나 이메일로 보내 주시면 됩니다.' },
        { title: '확인하고 예약하기', body: '각 예약 페이지에 포함 사항과 이용 조건이 나와 있습니다. 결제하기 전에 꼭 읽어 보세요.' },
        { title: '기사님 만나기', body: '투어나 전세차량을 예약했다면 약속한 픽업 장소에서 기사님을 만나고, 하루는 여러분의 속도대로 흘러갑니다.' },
      ],
    },
    group: {
      eyebrow: '단체 문의',
      heading: '더 큰 단체와 함께 가시나요, 아니면 준비 중이신가요?',
      body: '날짜와 인원, 생각하고 계신 장소를 보내 주세요. 일행에 맞는 차량과 견적으로 답해 드립니다.',
      whatsappCta: 'WhatsApp으로 단체 문의',
      emailLink: '또는 이메일 {email}',
      emailSubject: '단체 문의',
      greeting: {
        group: '안녕하세요 코코트립, 단체 여행에 대해 문의드리고 싶습니다.',
        concert: '안녕하세요 코코트립, 콘서트가 있는 날 밤 견적을 받고 싶습니다.',
        jeju: '안녕하세요 코코트립, 제주 여행을 계획하고 있습니다.',
      },
    },
    plan: {
      groups: {
        eyebrow: '단체',
        deco: DECO.groups,
        body: '날짜와 인원을 보내 주시면 일정에 맞는 차량을 찾아 드립니다.',
        cta: '단체 문의',
      },
      start: {
        eyebrow: '준비되셨다면',
        deco: DECO.start,
        body: '편한 방법을 골라 보세요.',
      },
    },
    details: {
      closeAria: '{name} 닫기',
      moodTag: '분위기 · {place}',
      placesHeading: '장소',
      doHeading: '이곳에서 하는 일',
      dayByDayHeading: '하루하루',
      nextStep: '다음 걸음',
      exampleTag: '예시 일정 · 정해진 상품이 아닙니다',
      dayLabel: '{n}일차',
      seeTour: '{tour} 보기',
      moodPlace: { old: '서울', taste: '서울·부산', sea: '제주' },
      old: {
        intro: '도심 한가운데 자리한 궁궐과 한옥 골목. 사람이 몰리기 전인 아침에 가면 가장 좋습니다.',
        places: [
          { name: '경복궁', text: '서울의 궁궐 가운데 가장 큰 궁궐. 넓은 마당 뒤로 산이 펼쳐집니다.' },
          { name: '북촌 한옥마을', text: '궁궐 사이로 이어진 전통 한옥 골목. 실제로 사람들이 살고 있으니 조용히 걸어 주세요.' },
          { name: '창덕궁', text: '언덕 자락에 안긴 궁궐. 본전 뒤로 정원과 정자가 이어집니다.' },
        ],
        does: [
          '아침 햇살 속에서 궁궐 마당 걷기',
          '한옥 골목을 거닐다 인사동이나 익선동에서 차 한잔 마시기',
          '한복을 입고 궁궐 주변에서 사진 남기기',
        ],
        plannerLink: '또는 여행 플래너로 나만의 서울 일정 짜기',
      },
      taste: {
        intro: '식사를 중심으로 하루를 짜 보세요. 시장에서의 점심, 길게 차려진 한 상, 혼자라면 시키지 않았을 한 접시.',
        places: [
          { name: '광장시장, 서울', text: '서울에서 가장 오래된 시장 중 하나. 긴 지붕 아래 먹거리 노점이 줄지어 있습니다.' },
          { name: '자갈치시장, 부산', text: '항구에 자리한 부산의 수산시장.' },
          { name: '인사동·익선동, 서울', text: '궁궐 가까이에 식당과 찻집이 모인 작은 골목들.' },
        ],
        does: [
          '양손에 간식을 들고 시장 노점 둘러보기',
          '자갈치에서 아래층에서 생선을 고르고 위층에서 먹기',
          '여러 가지 반찬이 올라온 한국식 한 상 앞에 앉기',
        ],
        cta: '여행 플래너로 맛집 일정 짜기',
        note: '플래너에서 할랄, 비건, 채식 식단에 맞는 식당을 걸러 볼 수 있습니다.',
      },
      sea: {
        intro: '검은 현무암과 오름, 해안도로로 이루어진 화산섬. 바다 곁에서 느리게 보내는 하루에 어울립니다.',
        places: [
          { name: '주상절리 절벽', text: '남쪽 해안에서 용암이 바다와 만나 굳은 육각형 현무암 기둥.' },
          { name: '성산일출봉', text: '동쪽 해안의 분화구 봉우리. 섬과 바다가 내려다보이는 전망을 보러 오릅니다.' },
          { name: '제주의 해안 마을', text: '돌담, 작은 포구, 그리고 제주의 여성 잠수부 해녀.' },
        ],
        does: [
          '기둥 위쪽 절벽 길 걷기',
          '이른 아침 분화구 봉우리에 올라 빛 만나기',
          '해안도로를 달리며 바다가 가장 예쁜 곳마다 멈춰 서기',
        ],
        cta: '여행 플래너로 제주 일정 짜기',
        whatsappLink: '또는 WhatsApp으로 제주 문의하기',
      },
      seoul: {
        intro: '처음 방문하는 서울, 사흘 일정.',
        days: [
          { title: '궁궐과 한옥.', text: '오전에는 경복궁, 이어서 북촌 한옥마을. 점심은 인사동에서 먹고, 저녁에는 청계천을 따라 걷습니다.' },
          { title: '시장과 전망.', text: '창덕궁을 보고 광장시장에서 점심을 먹은 뒤, 남산 N서울타워에 올라 일몰을 보고, 해가 진 뒤에는 명동으로.' },
          { title: '강.', text: '성수동 카페에서 여유로운 아침을 보내고, 오후와 저녁은 한강변에서.' },
        ],
        cta: '여행 플래너로 나만의 일정 만들기',
        tourLink: '또는 하루는 {tour}로',
      },
      busan: {
        intro: '아이들, 조부모님과 함께하는 여유로운 부산 이틀.',
        days: [
          { title: '언덕과 항구.', text: '일찍 감천문화마을, 점심은 자갈치시장, 오후에는 용두산공원, 다리에 불이 켜질 무렵에는 광안리 해변.' },
          { title: '사찰과 해변.', text: '바닷가 바위 위에 자리한 해동용궁사, 이어서 해운대 해변과 동백섬 산책.' },
        ],
        cta: '여행 플래너로 부산 일정 짜기',
        charterLink: '또는 전세차량 견적 받기',
        separate: {
          eyebrow: '이 예시와는 별개입니다',
          body: '코코트립은 하루짜리 프라이빗 투어 {tour}도 운영합니다. 방문지, 포함 사항, 가격은 투어 페이지에 있습니다.',
          cta: '{tour} 보기',
        },
      },
    },
    credits: {
      heading: '영상 출처',
      moonrise: '오프닝 영상은 코코트립이 편집했습니다. 서울 월출 장면: {author}, 「{title}」, {publisher}({source}), {license} 라이선스. 발췌·크기 조정·무음·페이드 처리.',
      sourceLink: '출처',
      other: '그 밖의 영상: {list}.',
      photosHeading: '사진 출처',
      photos: '서울 거리 사진: {author}, {license}, 일부를 잘라 씀. 공연 사진: {concert}. 차량 사진: 코코트립.',
    },
  },

  ja: {
    aria: { intro: '紹介', start: '旅を始める' },
    hero: {
      eyebrow: 'あなたに合わせた韓国プライベート旅行',
      titleLines: DECO.hero,
      accent: DECO.heroAccent,
      titleAria: '韓国の道はあなたのもの',
      lead: '自分で日程を組む、用意されたプライベートツアーを選ぶ、ドライバー付きの貸切車を予約する。始めやすいところからどうぞ。',
      planner: '旅行プランナー',
      tours: '日帰りツアー',
      charter: '貸切車',
      groupLead: '団体でのご旅行ですか？',
      groupLink: '団体のお問い合わせ',
      video: { play: '背景映像を再生', pause: '背景映像を一時停止' },
      creditsLink: '映像クレジット',
    },
    firstTour: {
      sectionAria: 'ソウルのプライベート日帰りツアー',
      eyebrow: 'プライベート日帰りツアー・ソウル',
      cta: 'コースを見る',
    },
    idea: {
      eyebrow: 'CocoTripの考え方',
      body: 'CocoTripの旅は、行き先のリストではなく「どんなふうに旅したいか」から始まります。旅のペース、同行者、大切にしたい瞬間をお聞かせください。道のりと時間配分は、私たちが一緒に考えます。',
    },
    moods: {
      eyebrow: '最初の一歩',
      titleLines: DECO.moods,
      intro: 'まだ行き先が決まっていなくても大丈夫です。気になるムードを開くと、訪れる場所、そこでの過ごし方、次の行き先がわかります。',
      openAria: '{name}の詳細を見る',
      items: {
        old: {
          name: '古きソウル',
          deco: DECO.oldSeoul,
          blurb: '宮殿と韓屋の路地、街が目覚める前の静けさ。',
          cta: 'ソウル・宮殿と韓屋',
          alt: 'ソウルの宮殿の庭にいる韓服姿の子どもたち',
        },
        taste: {
          name: '味と食卓',
          deco: DECO.taste,
          blurb: '市場めぐり、ゆっくりのランチ、聞かなければ出会えない一皿。',
          cta: 'ソウル・釜山・市場',
          alt: '上から見たビビンバとおかず',
        },
        sea: {
          name: '海と石',
          deco: DECO.sea,
          blurb: '火山の海岸と島の道。急いで行く場所はどこにもありません。',
          cta: '済州・海岸と火口',
          alt: '済州島の海岸に並ぶ玄武岩の柱',
        },
      },
    },
    routes: {
      eyebrow: 'モデルルート',
      titleLines: DECO.routes,
      accent: DECO.routesAccent,
      intro: '旅の流れがわかる日ごとのモデルルートがふたつと、ご依頼に応じてお見積もりする夜がひとつ。どれも決まった商品ではなく、あくまで例です。',
      items: {
        seoul: {
          badge: '例・ソウル',
          places: 'ソウル・景福宮・北村・漢江',
          length: '3日間',
          title: '初めてのソウル',
          body: '初めての韓国で、どこから始めればいいかわからない。朝は宮殿、混み合う前に韓屋の路地、昼は市場、夜は川辺へ。',
          cta: '3日間の例を見る',
          alt: '景福宮に座る韓服姿の三人の女性',
        },
        encore: {
          badge: 'ご依頼でお見積もり',
          places: 'ソウルのコンサートの夜',
          length: 'お問い合わせにて',
          title: 'アンコールの夜',
          body: 'チケットは手に入ったけれど、ホテルが会場から遠い？ 日付、会場、ホテル、人数をお知らせいただければ、その夜のお見積もりをお送りします。',
          cta: 'コンサート当日の見積もりを依頼',
          alt: '光るペンライトを掲げるコンサートの観客',
        },
        busan: {
          badge: '例・釜山',
          places: '釜山・甘川・海雲台・海東龍宮寺',
          length: '2日間',
          title: '家族で巡る海辺',
          body: '子ども二人と祖父母の一人、そして急がずに巡りたい海岸線。移動は短く、ランチはゆっくり、一日の終わりはビーチで。',
          cta: '2日間の例を見る',
          alt: '夕暮れの釜山・甘川文化村のカラフルな家々',
        },
      },
      busanTour: {
        eyebrow: '釜山の用意されたツアー・上のモデルルートとは別のものです',
        body: '{tour} — 甘川文化村、チャガルチ市場、龍頭山公園、広安里、海雲台をめぐる一日のプライベートツアーです。含まれる内容と料金はツアーページでご確認ください。',
        cta: '釜山ツアーを見る',
      },
      small: {
        jeju: { kicker: '済州・ムード', title: '済州の日の出の海岸', alt: '済州沖の小さな島に昇る朝日' },
        night: { kicker: 'ソウル・ツアー', alt: '夜にネオンが灯るソウルの通り' },
        river: { kicker: 'ソウル・例', title: '漢江の夕暮れ', alt: '夕暮れの漢江沿いのベンチ' },
        autumn: { kicker: 'どの地域でも・プランナー', title: '秋のルートを組む', alt: '紅葉した木々に囲まれた韓国の伝統建築' },
        bukchon: { kicker: 'ソウル・ツアー', alt: '北村の階段がある細い韓屋の路地' },
      },
    },
    photoAlt: {
      seoul: '瓦の軒と木々が続くソウルの静かな通り',
      encore: '明るく照らされたステージの前に集まる観客',
      busan: '釜山・甘川文化村の色とりどりの家々',
      car: '茶色のシートが並ぶスターリアの車内',
      old: '夕暮れどき、瓦屋根の家の間を通るソウルの路地',
      taste: '野菜と一緒に辛く炒めたタッカルビ',
      sea: '済州・城山の海辺',
    },
    ways: {
      eyebrow: '旅のスタイル',
      titleLines: DECO.ways,
      intro: 'それぞれ該当のページが開き、ご予約の前に詳細をご確認いただけます。',
      items: {
        planner: {
          kicker: '自分で組む',
          title: '旅行プランナー',
          body: '日程、都市、ペース、食事の希望をいくつか答えるだけで、スポット間の移動ルートまで入った日ごとのプランが届きます。',
          cta: 'プランナーを開く',
          alt: 'ソウル・北村の韓屋通り',
        },
        tours: {
          kicker: '用意された一日',
          title: '日帰りツアー',
          body: 'ソウルをはじめ各地のプライベート日帰りツアー。訪問先、時間、含まれる内容は各ツアーのページに載っています。',
          cta: 'ツアーを見る',
          alt: '韓服姿の観光客がいる景福宮の興礼門',
        },
        charter: {
          kicker: '自分だけのルート',
          title: '貸切車',
          body: 'ご自身のプランに合わせた専用車とドライバー。貸切車のページで、ステップに沿ってお見積もりを作れます。',
          cta: '貸切車の見積もり',
          alt: '釜山の桜並木の道路を走る車',
        },
      },
    },
    experiences: {
      eyebrow: '体験',
      lead: '心に残る瞬間',
      deco: DECO.remember,
      items: {
        palaces: { label: '宮殿と庭園', alt: '昌徳宮の秘苑にある彩色の東屋' },
        coast: { label: '海岸と島', alt: '海辺で休む済州の海女' },
        food: { label: '食と市場', alt: 'おかずを添えたビビンバ' },
        night: { label: '夜のソウル', alt: 'ネオンサインが灯る夜のソウルの街角' },
      },
    },
    drivers: {
      eyebrow: 'ドライバーと車両',
      heading: '違いを生むのは、ハンドルを握る人です。',
      body: '人数と荷物に合わせた、グループ専用の車とドライバー。選ぶ前に貸切車のページで各車両を確認できます。',
      vehicles: {
        staria: { name: 'Staria', text: '座席の配置により最大6〜7名' },
        sprinter: { name: 'スプリンター', text: '最大15名' },
        bus: { name: '貸切バス', text: 'さらに大人数のグループ。人数に応じてお見積もり' },
      },
      cta: '車両を比べる',
    },
    onRoad: {
      eyebrow: '道の上で',
      body: '窓の外を眺めてください。道路も駐車も時間も、別の誰かが見ています。',
    },
    how: {
      eyebrow: 'ご利用の流れ',
      titleLines: DECO.how,
      steps: [
        { title: '入口を選ぶ', body: '旅行プランナーで日程を組む、用意されたツアーを選ぶ、貸切車の料金を確かめる。' },
        { title: 'ルートを整える', body: '同行者と大切にしたいことをお知らせください。ご質問はWhatsAppまたはメールで承ります。' },
        { title: '確認してから予約', body: '各予約ページに含まれる内容とご利用条件が記載されています。お支払いの前にご確認ください。' },
        { title: 'ドライバーと合流', body: 'ツアーや貸切車をご予約の場合は、約束した集合場所でドライバーと合流し、一日はあなたのペースで進みます。' },
      ],
    },
    group: {
      eyebrow: '団体のお問い合わせ',
      heading: '大人数のグループでのご旅行、またはその計画中ですか？',
      body: '日程、人数、行きたい場所をお送りください。グループに合う車両とお見積もりをご案内します。',
      whatsappCta: 'WhatsAppで団体のお問い合わせ',
      emailLink: 'またはメール {email}',
      emailSubject: '団体のお問い合わせ',
      greeting: {
        group: 'こんにちは、CocoTripさん。団体旅行についてお問い合わせしたいです。',
        concert: 'こんにちは、CocoTripさん。コンサートの夜のお見積もりをお願いしたいです。',
        jeju: 'こんにちは、CocoTripさん。済州旅行を計画しています。',
      },
    },
    plan: {
      groups: {
        eyebrow: '団体',
        deco: DECO.groups,
        body: '日程と人数をお知らせいただければ、プランに合う車両をご提案します。',
        cta: '団体のお問い合わせ',
      },
      start: {
        eyebrow: '準備ができたら',
        deco: DECO.start,
        body: 'ご自身に合う方法をお選びください。',
      },
    },
    details: {
      closeAria: '{name}を閉じる',
      moodTag: 'ムード・{place}',
      placesHeading: '訪れる場所',
      doHeading: '過ごし方',
      dayByDayHeading: '日ごとの流れ',
      nextStep: '次のステップ',
      exampleTag: 'モデルプラン・決まった商品ではありません',
      dayLabel: '{n}日目',
      seeTour: '{tour}を見る',
      moodPlace: { old: 'ソウル', taste: 'ソウル・釜山', sea: '済州' },
      old: {
        intro: '都心にある王宮と韓屋の路地。混み合う前の朝がいちばんおすすめです。',
        places: [
          { name: '景福宮', text: 'ソウルの王宮で最大規模。広い中庭の背後に山々が望めます。' },
          { name: '北村韓屋村', text: '宮殿の間に続く伝統的な韓屋の路地。実際に人が暮らしているので、静かに歩きましょう。' },
          { name: '昌徳宮', text: '丘に抱かれた宮殿。正殿の奥に庭園と東屋が続きます。' },
        ],
        does: [
          '朝の光の中で宮殿の中庭を歩く',
          '韓屋の路地を散策し、仁寺洞や益善洞でお茶を一杯',
          '韓服を着て宮殿のまわりで写真を撮る',
        ],
        plannerLink: 'またはプランナーで自分だけのソウル日程を組む',
      },
      taste: {
        intro: '食事を軸に一日を組み立てます。市場でのランチ、長いテーブル、ひとりでは頼まなかったであろう一皿。',
        places: [
          { name: '広蔵市場（ソウル）', text: 'ソウルで最も古い市場のひとつ。長い屋根の下に屋台が並びます。' },
          { name: 'チャガルチ市場（釜山）', text: '港沿いにある釜山の海鮮市場。' },
          { name: '仁寺洞・益善洞（ソウル）', text: '宮殿の近くにレストランや茶屋が集まる小さな通り。' },
        ],
        does: [
          '両手に名物をつまみながら市場の屋台をはしごする',
          'チャガルチで一階で魚を選び、二階でいただく',
          '小皿のおかずがたくさん並ぶ韓国式の食卓を囲む',
        ],
        cta: 'プランナーでグルメの立ち寄り先を組む',
        note: 'プランナーでは、ハラール、ヴィーガン、ベジタリアンの食事に合うレストランを絞り込めます。',
      },
      sea: {
        intro: '黒い岩と火口の丘、海岸道路が続く火山島。海辺でゆっくり過ごす日にぴったりです。',
        places: [
          { name: '柱状節理（済州）', text: '南海岸で溶岩が海と出会ってできた、六角形の玄武岩の柱。' },
          { name: '城山日出峰', text: '東海岸にある火口の峰。島と海を見渡す眺めを求めて登ります。' },
          { name: '済州の海辺の村', text: '石垣、小さな港、そして済州の女性ダイバー「海女（ヘニョ）」。' },
        ],
        does: [
          '石柱の上の崖の道を歩く',
          '朝早く火口の峰に登り、光を浴びる',
          '海岸道路をドライブし、海がいちばんきれいに見える場所で立ち止まる',
        ],
        cta: 'プランナーで済州の日程を組む',
        whatsappLink: 'またはWhatsAppで済州について相談する',
      },
      seoul: {
        intro: '初めての訪問のための、ソウル三日間。',
        days: [
          { title: '宮殿と韓屋。', text: '午前は景福宮、続いて北村韓屋村へ。昼食は仁寺洞で、夕方は清渓川沿いを散歩します。' },
          { title: '市場と眺望。', text: '昌徳宮を見学し、広蔵市場で昼食。その後、南山のNソウルタワーで夕日を眺め、日が暮れたら明洞へ。' },
          { title: '川辺。', text: '聖水洞のカフェでゆったりした朝を過ごし、午後から夕方は漢江沿いへ。' },
        ],
        cta: 'プランナーで自分だけのプランを作る',
        tourLink: 'またはそのうちの一日を{tour}にする',
      },
      busan: {
        intro: '子どもや祖父母と過ごす、ゆったりとした釜山二日間。',
        days: [
          { title: '丘と港。', text: '朝早く甘川文化村へ。昼食はチャガルチ市場、午後は龍頭山公園、橋に灯がともる頃に広安里ビーチへ。' },
          { title: '寺と浜辺。', text: '海辺の岩場に建つ海東龍宮寺を訪れ、その後は海雲台ビーチと冬柏島の散策。' },
        ],
        cta: 'プランナーで釜山の日程を組む',
        charterLink: 'または貸切車の見積もりを取る',
        separate: {
          eyebrow: 'このモデルルートとは別のものです',
          body: 'CocoTripでは、一日のプライベートツアー「{tour}」も運営しています。訪問先、含まれる内容、料金はツアーページに載っています。',
          cta: '{tour}を見る',
        },
      },
    },
    credits: {
      heading: '映像クレジット',
      moonrise: 'オープニング映像はCocoTripが編集しました。ソウルの月の出の映像：{author}、「{title}」、{publisher}（{source}）、{license}でライセンス。抜粋、サイズ調整、消音、フェード処理を行っています。',
      sourceLink: '出典',
      other: 'その他の映像：{list}。',
      photosHeading: '写真クレジット',
      photos: 'ソウルの通りの写真：{author}、{license}、一部を切り抜いて使用。コンサートの写真：{concert}。車両の写真：CocoTrip。',
    },
  },

  zh: {
    aria: { intro: '简介', start: '开始规划' },
    hero: {
      eyebrow: '为你安排的韩国私人旅行',
      titleLines: DECO.hero,
      accent: DECO.heroAccent,
      titleAria: '韩国的路，由你来走',
      lead: '自己安排行程、选择现成的私人一日游，或预订带司机的包车。从适合你的地方开始。',
      planner: '行程规划',
      tours: '一日游',
      charter: '包车',
      groupLead: '团体出行？',
      groupLink: '发送团体咨询',
      video: { play: '播放背景视频', pause: '暂停背景视频' },
      creditsLink: '视频来源',
    },
    firstTour: {
      sectionAria: '首尔私人一日游',
      eyebrow: '私人一日游 · 首尔',
      cta: '查看路线',
    },
    idea: {
      eyebrow: '我们的想法',
      body: 'CocoTrip 的旅行从“你想怎样出行”开始，而不是一份景点清单。告诉我们你喜欢的节奏、同行的人和最想留住的瞬间，路线与时间安排由我们一起来规划。',
    },
    moods: {
      eyebrow: '从哪里开始',
      titleLines: DECO.moods,
      intro: '还没想好去哪些城市也没关系。点开一种氛围，就能看到那里有哪些地方、可以做什么，以及下一步去哪里。',
      openAria: '查看{name}详情',
      items: {
        old: {
          name: '老首尔',
          deco: DECO.oldSeoul,
          blurb: '宫殿、韩屋小巷，以及城市苏醒之前的宁静。',
          cta: '首尔 · 宫殿与韩屋',
          alt: '首尔宫殿庭院里身穿韩服的孩子们',
        },
        taste: {
          name: '美味与餐桌',
          deco: DECO.taste,
          blurb: '逛市场、慢悠悠的午餐，还有要开口问才能遇到的料理。',
          cta: '首尔·釜山 · 市场',
          alt: '俯拍的拌饭和小菜',
        },
        sea: {
          name: '海与石',
          deco: DECO.sea,
          blurb: '火山海岸与海岛公路，哪里都不必赶着去。',
          cta: '济州 · 海岸与火山口',
          alt: '济州岛海岸的玄武岩石柱',
        },
      },
    },
    routes: {
      eyebrow: '示例路线',
      titleLines: DECO.routes,
      accent: DECO.routesAccent,
      intro: '两个按天安排的示例，展示一趟旅行可以怎样展开，另有一个按需报价的夜晚。这些都是示例，不是固定产品。',
      items: {
        seoul: {
          badge: '示例 · 首尔',
          places: '首尔 · 景福宫 · 北村 · 汉江',
          length: '3天',
          title: '初见首尔',
          body: '第一次来韩国，不知道从哪里开始？早上逛宫殿，趁人少走韩屋小巷，中午去市场吃饭，夜晚到江边散步。',
          cta: '查看3天示例',
          alt: '坐在景福宫里的三位身穿韩服的女性',
        },
        encore: {
          badge: '按需报价',
          places: '首尔的演唱会之夜',
          length: '咨询后报价',
          title: '安可之夜',
          body: '票已经到手，酒店却离场馆很远？告诉我们日期、场馆、酒店和人数，我们会回复那一晚的报价。',
          cta: '咨询演唱会当晚报价',
          alt: '举着发光应援棒的演唱会观众',
        },
        busan: {
          badge: '示例 · 釜山',
          places: '釜山 · 甘川 · 海云台 · 海东龙宫寺',
          length: '2天',
          title: '家人同行的海岸',
          body: '两个孩子，一位老人，还有一段不用赶时间的海岸线。车程短，午餐悠闲，每天的最后停在海滩。',
          cta: '查看2天示例',
          alt: '黄昏时釜山甘川文化村色彩缤纷的房屋',
        },
      },
      busanTour: {
        eyebrow: '釜山的现成一日游 · 与上面的示例无关',
        body: '{tour}——一天时间游览甘川文化村、札嘎其市场、龙头山公园、广安里和海云台的私人行程。包含内容和价格请在行程页面查看。',
        cta: '查看釜山一日游',
      },
      small: {
        jeju: { kicker: '济州 · 氛围', title: '济州日出海岸', alt: '济州外海小岛上空的日出' },
        night: { kicker: '首尔 · 旅游', alt: '夜晚霓虹闪烁的首尔街道' },
        river: { kicker: '首尔 · 示例', title: '汉江之夜', alt: '日落时分首尔汉江边的长椅' },
        autumn: { kicker: '任意地区 · 行程规划', title: '规划秋日路线', alt: '红色秋叶环绕的韩国传统殿宇' },
        bukchon: { kicker: '首尔 · 旅游', alt: '北村带台阶的狭窄韩屋小巷' },
      },
    },
    photoAlt: {
      seoul: '首尔一条有瓦檐和绿树的安静街道',
      encore: '明亮舞台前的演唱会观众',
      busan: '釜山甘川文化村的彩色房屋',
      car: 'Staria 车内的棕色座椅',
      old: '黄昏时分，首尔瓦房之间的小巷',
      taste: '和蔬菜一起炒的香辣鸡排',
      sea: '济州城山的海边',
    },
    ways: {
      eyebrow: '出行方式',
      titleLines: DECO.ways,
      intro: '每一项都会打开对应页面，预订前可以先查看详细信息。',
      items: {
        planner: {
          kicker: '自己安排',
          title: '行程规划',
          body: '回答几个关于日期、城市、节奏和饮食的问题，就能得到包含景点之间路线的每日行程。',
          cta: '打开行程规划',
          alt: '首尔北村的韩屋街道',
        },
        tours: {
          kicker: '现成的一日行程',
          title: '一日游',
          body: '首尔及其他地区的私人一日游，停留地点、时间和包含内容都写在各自的页面上。',
          cta: '浏览一日游',
          alt: '景福宫兴礼门前身穿韩服的游客',
        },
        charter: {
          kicker: '专属路线',
          title: '包车',
          body: '为你的行程配备专用车辆和司机。可在包车页面一步步生成报价。',
          cta: '获取包车报价',
          alt: '行驶在釜山樱花夹道公路上的汽车',
        },
      },
    },
    experiences: {
      eyebrow: '体验',
      lead: '难忘的瞬间',
      deco: DECO.remember,
      items: {
        palaces: { label: '宫殿与庭园', alt: '昌德宫后苑里彩绘的亭阁' },
        coast: { label: '海岸与海岛', alt: '在海边休息的济州海女' },
        food: { label: '美食与市场', alt: '配小菜的拌饭' },
        night: { label: '夜幕下的首尔', alt: '夜晚亮着霓虹招牌的首尔街角' },
      },
    },
    drivers: {
      eyebrow: '司机与车辆',
      heading: '差别就在于坐在驾驶座上的那个人。',
      body: '按你们的人数和行李配备专用车辆和司机。选择之前，可在包车页面查看每种车型。',
      vehicles: {
        staria: { name: 'Staria', text: '视座位布局，最多6至7人' },
        sprinter: { name: '斯宾特', text: '最多15人' },
        bus: { name: '包车大巴', text: '更大的团体，按人数报价' },
      },
      cta: '比较车型',
    },
    onRoad: {
      eyebrow: '在路上',
      body: '看看窗外吧。路况、停车和时间，都有别人替你留意。',
    },
    how: {
      eyebrow: '使用流程',
      titleLines: DECO.how,
      steps: [
        { title: '选择起点', body: '用行程规划安排每一天，或选择现成的一日游，或查看包车报价。' },
        { title: '完善路线', body: '告诉我们同行的人和你看重的事。有疑问可通过 WhatsApp 或邮件联系我们。' },
        { title: '先确认，再预订', body: '每个预订页面都会列出包含内容和条款，付款前请先阅读。' },
        { title: '与司机会合', body: '预订了一日游或包车时，司机会在约定的上车地点等你，这一天按你的节奏进行。' },
      ],
    },
    group: {
      eyebrow: '团体咨询',
      heading: '要带大一点的团体出行，或正在筹划？',
      body: '请发来日期、人数和想去的地方，我们会回复适合你们团体的车型和报价。',
      whatsappCta: '用 WhatsApp 咨询团体出行',
      emailLink: '或发邮件至 {email}',
      emailSubject: '团体咨询',
      greeting: {
        group: '你好 CocoTrip，我想咨询团体出行。',
        concert: '你好 CocoTrip，我想咨询演唱会当晚的报价。',
        jeju: '你好 CocoTrip，我正在计划去济州的旅行。',
      },
    },
    plan: {
      groups: {
        eyebrow: '团体',
        deco: DECO.groups,
        body: '把日期和人数发给我们，我们会按行程匹配合适的车辆。',
        cta: '团体咨询',
      },
      start: {
        eyebrow: '准备好了就出发',
        deco: DECO.start,
        body: '选一种适合你的方式。',
      },
    },
    details: {
      closeAria: '关闭{name}',
      moodTag: '氛围 · {place}',
      placesHeading: '地点',
      doHeading: '可以做什么',
      dayByDayHeading: '每日安排',
      nextStep: '下一步',
      exampleTag: '示例行程 · 并非固定产品',
      dayLabel: '第{n}天',
      seeTour: '查看{tour}',
      moodPlace: { old: '首尔', taste: '首尔·釜山', sea: '济州' },
      old: {
        intro: '位于市中心的王宫与韩屋小巷，趁人多之前的早晨去最好。',
        places: [
          { name: '景福宫', text: '首尔最大的王宫，宽阔的庭院后方是连绵的山景。' },
          { name: '北村韩屋村', text: '分布在宫殿之间的传统韩屋小巷。这里有居民生活，请轻声慢行。' },
          { name: '昌德宫', text: '依山而建的宫殿，正殿后方有庭园和亭阁。' },
        ],
        does: [
          '在晨光中漫步宫殿庭院',
          '漫步韩屋小巷，在仁寺洞或益善洞喝杯茶',
          '穿上韩服，在宫殿周围拍照',
        ],
        plannerLink: '或在行程规划里安排你自己的首尔行程',
      },
      taste: {
        intro: '以三餐为中心安排一天：市场里的午餐、一整桌饭菜，还有一道你自己不会点的菜。',
        places: [
          { name: '广藏市场（首尔）', text: '首尔历史最悠久的市场之一，一条长长的屋顶下排满了小吃摊。' },
          { name: '札嘎其市场（釜山）', text: '位于港边的釜山海鲜市场。' },
          { name: '仁寺洞与益善洞（首尔）', text: '宫殿附近餐厅和茶馆聚集的小街巷。' },
        ],
        does: [
          '双手各拿一份小吃，逛遍市场摊位',
          '在札嘎其楼下挑鱼，到楼上享用',
          '坐下来享用摆满各式小菜的韩式餐桌',
        ],
        cta: '在行程规划里安排美食站点',
        note: '行程规划可以按清真、纯素或素食饮食筛选餐厅。',
      },
      sea: {
        intro: '黑色岩石、火山口山丘与海岸公路构成的火山岛，最适合在海边慢慢度过的日子。',
        places: [
          { name: '柱状节理崖', text: '南部海岸熔岩与海相遇形成的六边形玄武岩石柱。' },
          { name: '城山日出峰', text: '东海岸的火山口山峰，人们登顶是为了俯瞰海岛与大海。' },
          { name: '济州的海边村庄', text: '石墙、小渔港，还有济州的女潜水员——海女。' },
        ],
        does: [
          '沿石柱上方的崖顶小路漫步',
          '清晨登上火山口山峰，迎接第一缕光',
          '沿海岸公路驱车，在海景最美的地方随时停车',
        ],
        cta: '在行程规划里安排济州行程',
        whatsappLink: '或通过 WhatsApp 咨询济州',
      },
      seoul: {
        intro: '第一次来首尔的三天行程。',
        days: [
          { title: '宫殿与韩屋。', text: '上午游览景福宫，接着去北村韩屋村。午餐在仁寺洞，傍晚沿清溪川散步。' },
          { title: '市场与风景。', text: '参观昌德宫，在广藏市场吃午餐，再登上南山的N首尔塔看日落，天黑后去明洞。' },
          { title: '江边。', text: '上午在圣水洞的咖啡馆悠闲度过，下午和傍晚沿汉江漫步。' },
        ],
        cta: '在行程规划里制定你自己的版本',
        tourLink: '或让其中一天改走{tour}',
      },
      busan: {
        intro: '带着孩子和长辈，悠闲的釜山两日。',
        days: [
          { title: '山坡与港口。', text: '一早去甘川文化村，午餐在札嘎其市场，下午游龙头山公园，大桥亮灯时来到广安里海滩。' },
          { title: '寺庙与海滩。', text: '先去建在海边岩石上的海东龙宫寺，再到海云台海滩，并在冬柏岛散步。' },
        ],
        cta: '在行程规划里安排釜山行程',
        charterLink: '或获取包车报价',
        separate: {
          eyebrow: '与此示例无关',
          body: 'CocoTrip 还提供一日私人行程“{tour}”。停留地点、包含内容和价格都在行程页面上。',
          cta: '查看{tour}',
        },
      },
    },
    credits: {
      heading: '视频来源',
      moonrise: '开场视频由 CocoTrip 剪辑。首尔月出画面：{author}，「{title}」，{publisher}（{source}），依据 {license} 授权；经节选、调整尺寸、静音和淡入淡出处理。',
      sourceLink: '来源',
      other: '其他画面：{list}。',
      photosHeading: '照片来源',
      photos: '首尔街道照片：{author}，{license}，有裁剪。演唱会照片：{concert}。车辆照片：CocoTrip。',
    },
  },
};

/** Falls back to English for unknown languages, like `pickHomeCopy`. */
export function pickHomeV3Copy(language: string): HomeV3Copy {
  return HOME_V3_COPY[language as HomeV3Lang] || HOME_V3_COPY.en;
}
