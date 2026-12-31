# 패키지 일정 콘텐츠 카드와 예정 호텔

저장된 패키지 일정표의 일차에 회사 공용 콘텐츠(관광지·식당·선택관광)를 카드로, 호텔을 그 일차의 호텔 칸에 예정으로 연결한다. 패키지 일차 저장은 일차별 일정 문구·식사만 쓴다. 카드와 호텔은 그 뒤에 이 흐름으로 한 번에 붙인다.

## 언제 쓰나

- 패키지 등록(`product_import_approve`)이 `completed`·`result.finalCheck='verified'`까지 끝난 같은 작업: `productId/scheduleId`를 생략하면 그 작업의 상품·일정표를 쓴다. 시즌까지 끝난 뒤, **행사를 만들기 전에** 붙인다. 행사는 만들 때 일정을 복사해 가므로 나중에 붙인 카드·호텔은 행사에 들어가지 않는다. `completed`이면 `product_import_resume({id,departure:{create:true,status}})`로 행사를 만든다.
- 이미 저장된 패키지 상품의 일정표: `productId`와 `scheduleId`를 지정한다. 일정표 번호는 상품 일정 탭 목록의 일정표다(`/tour/master_product_schedule/<scheduleId>/detail/`).

## 순서

1. `product_day_contents_prepare({id, dayContents})`
2. `product_day_contents_review({id})`: 일정표 상세 JSON, 콘텐츠별 재사용·신규 생성, 이미 저장된 카드와 연결된 호텔을 읽기만 하고 일차별 요약과 `planDigest`를 돌려준다. 호텔이 빈 숙박일이 요약에 나오면 기내 숙박이 맞는지 확인하고, 아니면 고쳐서 다시 prepare한다.
3. 사용자가 등록을 지시했거나 맡겼으면 추가 질문 없이 `product_day_contents_register({id, companyId, accountName, planDigest, delegation:{explicitUserRequest:true, userInstruction:'직접 사용자의 원문'}})`. 백그라운드로 실행한다.
4. `product_import_get({id})`에서 받은 `revision`으로 `product_import_get({id,afterRevision:revision,waitMs:30000})`를 이어 호출한다. `unchanged:true`면 같은 변경 번호로 기다린다. `.dayContents`의 `stage`(`contents`, `day:N`, `hotels:N`, `final`)와 `completedDays/dayCount`로 진행을 알린다. `status='completed'`이면 `result.days[].cards[]`(카드 행 번호 `detailId`, 연결 콘텐츠 번호)와 `result.days[].hotels`(연결한 호텔 번호)를 보고한다.

## dayContents 형식

```json
{
  "productId": "65276", "scheduleId": "98832",
  "contents": [
    { "type": "place", "key": "gold-dredge", "name": "골드 드레지 8", "cityLabel": "페어뱅크스(FAI)", "description": "…" },
    { "type": "hotel", "key": "river-hotel", "name": "가상 리버 호텔", "cityLabel": "페어뱅크스(FAI)", "description": "…", "star": 4 }
  ],
  "days": [
    { "day": 2, "cards": [
      { "type": "place", "title": "페어뱅크스 시내 관광", "contents": [ { "contentId": "134980" }, { "name": "치나 온천", "cityLabel": "페어뱅크스(FAI)" }, "gold-dredge" ] },
      { "type": "optionaltour", "contents": [ { "contentId": "14617" } ] }
    ], "hotels": [ "river-hotel", { "name": "가상 레이크 호텔", "cityLabel": "페어뱅크스(FAI)" } ] },
    { "day": 3, "hotels": [ "river-hotel" ] }
  ]
}
```

- 일차마다 `cards`와 `hotels` 중 하나 이상을 넣는다.
- `days[].cards[]`는 그 일차의 **마지막 단계 뒤에 순서대로 추가**된다. 기존 일정 행·식사·호텔·이미지는 바꾸지 않는다.
- `type`: `place`(관광지, 일정 유형 4) · `meal`(식당, 3) · `optionaltour`(선택관광, 8). 쇼핑·미팅장소는 일정 카드가 아니다(쇼핑센터는 상세 `content.detail.shopping`).
- `title?`(카드 제목, 비우면 ERP가 첫 콘텐츠 이름을 보여줌), `description?`(카드 메모) — HTML 없이.
- `contents[]` 참조 3가지(카드 type과 같은 종류여야 함):
  - `{ "contentId": "134980" }` — 기존 콘텐츠 번호. 검토에서 활성 상태와 이름을 확인한다.
  - `{ "name", "cityLabel" }` — 같은 종류·도시·이름의 활성 콘텐츠가 정확히 하나 있어야 한다.
  - `"key"` 또는 `{ "key" }` — `contents`에 정의한 항목. 같은 종류·도시·이름이 있으면 재사용, 없으면 콘텐츠 등록과 같은 방식으로 만든다(형식·사진·돈 칸 원칙은 [contents.md](contents.md)).
- 새로 만드는 콘텐츠에는 원문의 같은 이름 사진을 `images`에 넣는다. 상품 등록이 끝난 뒤에도 같은 작업에서 `product_import_images`로 카드용 사진을 더 모을 수 있다(최대 20장, 저장된 상품에는 영향 없음). 재사용하는 기존 콘텐츠의 사진은 바꾸지 않으므로 사진 없는 기존 콘텐츠는 사용자에게 알린다.
- `contents`에 정의한 항목은 반드시 어느 카드나 `hotels`에서든 쓰여야 한다.

## 예정 호텔(`days[].hotels`)

- 참조 형식은 카드와 같다(`"key"`, `{contentId}`, `{name, cityLabel}`). 하루 30곳까지이며 실제 ERP에서는 하루 15곳까지 확인했다. 새 호텔 정보는 [contents.md](contents.md)의 호텔 항목대로 채운다.
- **원문에 호텔이나 후보가 있으면** 접힌 목록과 호텔별 상세보기를 모두 열어 전부 등록하고, 숙박하는 모든 일차에 연결한다. 후보가 여러 날 공통이면 그 일차마다 같은 목록을 넣는다.
- 기내 숙박일과 마지막 날(귀국일)에는 넣지 않는다. 그 날의 "호텔 없음" 표시는 정상이다.
- 원문에 호텔 이름이 없으면 지어내지 않는다. 호텔 칸이 비어 있다고 사용자에게 알린다.
- **예정은 확정이 아니다.** 항상 예정으로만 저장하며 확정 값은 받지 않는다. 홈페이지는 이름만 "A | B | C"로 보여 주고 예정 표시가 없어 한 곳뿐이면 확정처럼 보인다. 그래서 "출발 3일 전 확정" 같은 원문 안내가 일차 본문에 있어야 한다. 빠졌으면 카드의 `description`에 넣는다.
- 이미 연결된 호텔은 그대로 두고 빠진 것만 추가한다. ERP에서 확정된 호텔이 계획에 있으면 멈춘다.
- 이미 만든 행사에는 연결하지 않는다. 행사는 자기 일정을 따로 가지므로 ERP 행사 일정에서 직접 넣도록 알린다. 새 행사는 만든 뒤 호텔까지 복사됐는지 상품 일정과 비교하고, 다르면 완료로 처리하지 않는다. 실제 ERP에서 예정 호텔 1곳이 새 행사에 복사되는 것을 확인했다(2026-12-31).

## 재실행·실패

- 계획한 카드가 이미 그대로 저장된 일차는 다시 쓰지 않고 그 행 번호를 결과로 쓴다. 일부만 있으면 멈추고 ERP 확인을 요청한다.
- 일차 저장 응답이 오류(4xx/5xx)이고 재조회에서 일정이 그대로면 원인을 고친 뒤 같은 검토로 다시 실행할 수 있다.
- 호텔은 저장 뒤 그 호텔 칸에 계획한 호텔만 예정으로 추가됐고 나머지 일정이 그대로인지 확인한다. 다르면 멈추고, 다시 실행해도 통과시키지 않는다.
- 응답을 받지 못했고 재조회에도 카드나 호텔이 없으면 결과가 불명확하므로 자동 재시도하지 않는다. 작업번호와 장부를 보존하고 ERP에서 확인한다.
