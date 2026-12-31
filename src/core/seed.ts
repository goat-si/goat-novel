import { makeChapter, type Book } from "./model.ts";

const opening = `비가 그친 뒤, 창문은 바다보다 먼저 빛났다.

서점을 물려받은 지 사흘째였다. 아직도 손님들은 들어서자마자 언니를 찾았다. 하린은 그럴 때마다 장부 사이에 끼워 둔 기차표를 만지작거렸다.

돌아오는 날짜가 적혀 있지 않은 표였다.

그날 저녁, 하린은 마지막 손님이 두고 간 우산을 접다가 손잡이에서 작은 나침반을 발견했다. 바늘은 줄곧 서점 안쪽을 가리켰다.`;

const door = `역 앞 작은 서점에는 문이 하나 더 있었다.

하린이 그 문을 찾아낸 건 순전히 비 때문이었다. 밤새 젖은 시집들을 말리려고 책장을 조금 밀었을 때, 벽지가 손바닥만큼 떨어져 나갔다. 그 밑에 손잡이가 있었다.

둥근 놋쇠 손잡이. 오래 쥐고 있던 사람의 온기가 아직 거기 남아 있는 것 같았다.

“그쪽은 이제 아무도 안 써요.”

신문을 받으러 온 역장이 말했다. 하린은 그가 벗어 놓은 장화를 내려다보았다. 밑창에서 흰 모래가 조금씩 흘러나왔다.

이 마을에서 가장 가까운 바다는 기차로 세 시간 거리였다.

“언니도 저 문을 알았나요?”

역장은 신문을 겨드랑이 아래로 옮겨 끼웠다. 그러고는 하린의 어깨 너머를 오래 바라보았다.

“저 문은 미라 씨가 달아 놓은 건데.”

기차가 지나갔다. 유리창이 잘게 떨리고, 책상 위의 나침반 바늘이 한 바퀴 돌았다. 하린은 손잡이에 귀를 댔다.

파도가 밀려왔다. 아주 가까운 데서.`;

const letter = `편지는 도착 날짜보다 먼저 젖어 있었다.

하린은 봉투를 뒤집어 보았다. 발신인 자리에는 주소 대신 작은 파도 표시가 찍혀 있었다.

봉투 안에는 돌아오는 기차표 한 장과 짧은 문장이 들어 있었다.

‘하린아, 올 때는 가게 문을 잠그지 마.’

서점 안의 모든 시계가 한 박자 늦게 움직였다.`;

export function seedBook(): Book {
  const chapters = [makeChapter("비가 그친 자리", opening, 0), makeChapter("두 번째 문", door, 1), makeChapter("젖은 편지", letter, 2)];
  chapters[1]!.scenes[0]!.stage = "쓰기";
  chapters[1]!.scenes[0]!.beat = "역장의 장화에서 모래가 떨어진다.";
  const now = Date.now();
  return {
    id: "demo-novel", title: "창문에 남은 파도", author: "서윤", format: "md", encoding: "utf-8",
    chapters, readingCursor: { chapterIndex: 1, paragraphIndex: 5, charOffset: 15 },
    bible: {
      characters: [
        { id: "harin", name: "하린", aliases: ["동생"], description: "언니가 떠난 뒤 서점을 맡았다.", knowledge: { "문의 주인": "알아내는 중", "모래의 출처": "모름" } },
        { id: "station", name: "역장", aliases: [], description: "매일 아침 서점에서 신문을 받아 간다.", knowledge: { "문의 주인": "미라", "모래의 출처": "알고 있음" } },
        { id: "mira", name: "미라", aliases: ["언니"], description: "서점에 두 번째 문을 달았다.", knowledge: { "문의 주인": "자신", "모래의 출처": "알고 있음" } },
      ],
      foreshadowing: [
        { id: "sand", title: "장화 속 흰 모래", plantedIn: "2장", status: "planted" },
        { id: "ticket", title: "날짜 없는 기차표", plantedIn: "1장", resolvedIn: "3장", status: "resolved" },
      ],
      items: [{ id: "compass", name: "나침반", description: "북쪽 대신 서점 안쪽을 가리킨다.", status: "하린의 책상 위" }],
      locations: [{ id: "shop", name: "역 앞 서점", description: "바다에서 기차로 세 시간 거리." }],
      timeline: [{ id: "rain", name: "사흘째 밤", description: "하린이 우산 손잡이에서 나침반을 찾는다." }],
    },
    notes: [
      { id: "brass", chapterIndex: 1, paragraphIndex: 2, quote: "둥근 놋쇠 손잡이", body: "언니가 마지막으로 손을 댄 곳일까?", kind: "note", color: "amber", createdAt: now },
      { id: "boots", chapterIndex: 1, paragraphIndex: 4, quote: "흰 모래", body: "첫 장의 나침반과 이어지는 단서.", kind: "highlight", color: "blue", createdAt: now },
    ],
    bookmarks: [{ id: "opening", chapterIndex: 0, label: "비가 그친 자리", createdAt: now }],
    rev: 1, updatedAt: now,
  };
}
