#!/bin/bash
# 다른 맥에 설치할 '라온 교회 올인원 설치 묶음'(zip)을 만듭니다.
# 교회 자료(data 폴더), API 키(.env.local), 부품 폴더(node_modules), 백업 폴더는 넣지 않습니다.
# 사용: installer/make-package.sh [만들 위치, 기본: 바탕화면]
set -eu
HUB="$(cd "$(dirname "$0")/.." && pwd)"
PF="${PRAISEFLOW_DIR:-$HOME/Documents/praiseflow---예배-찬양-큐레이터}"
OUT="${1:-$HOME/Desktop}"
# 배포 전 전체 점검(하네스): 하나라도 실패하면 배포 파일을 만들지 않는다 (같은 코드로 이미 통과했으면 건너뜀)
node "$HUB/tests/run.js" --if-needed || { echo "✗ 점검이 실패해서 배포 파일을 만들지 않습니다. 위의 실패 내용을 고친 뒤 다시 실행하세요."; exit 1; }
STAMP="$(date +%Y%m%d)"
WORK="$(mktemp -d)/교회올인원-설치"
mkdir -p "$WORK/apps"

echo "▶ 라온 교회 올인원"
rsync -a --exclude data --exclude node_modules --exclude dist --exclude .git --exclude docs --exclude .DS_Store "$HUB/" "$WORK/교회 올인원/"

if [ -d "$PF" ]; then
  echo "▶ PraiseFlow"
  rsync -a --exclude node_modules --exclude dist --exclude .git --exclude .env.local --exclude '*.local' --exclude 'backup-*' --exclude .DS_Store "$PF/" "$WORK/apps/PraiseFlow/"
else echo "⚠️  PraiseFlow 폴더가 없어 빼고 만듭니다: $PF"; fi

# 예배송출: 윈도우 묶음처럼 공개 저장소 최신 릴리스의 맥 파일을 받아 확인값을 맞춰 보고 넣는다 (이 맥에 깔린 앱의 이름·버전과 상관없이 늘 최신).
# CASTER_APP 을 주거나 받지 못하면 이 맥의 앱(라온예배송출.app · 예전 이름 예배송출.app)을 넣는다
CASTER_REPO="raon-easypaster/worship-caster"
CASTER_ID="kr.easypastor.worship-caster"
CACHE="$HOME/.raon-workspace/build-cache"
CX="$(mktemp -d)"
caster_app=""
if [ -z "${CASTER_APP:-}" ]; then
  mkdir -p "$CACHE"
  CTAG="$(gh release view -R "$CASTER_REPO" --json tagName -q .tagName 2>/dev/null || curl -sfL "https://api.github.com/repos/$CASTER_REPO/releases/latest" | python3 -c 'import json,sys;print(json.load(sys.stdin)["tag_name"])' 2>/dev/null || true)"
  CMZ="$CACHE/WorshipCaster-mac-$CTAG.zip"
  if [ -n "$CTAG" ] && [ ! -f "$CMZ" ]; then
    if curl -sfL "https://github.com/$CASTER_REPO/releases/download/$CTAG/WorshipCaster-mac.zip" -o "$CMZ.part" \
      && curl -sfL "https://github.com/$CASTER_REPO/releases/download/$CTAG/SHA256SUMS.txt" -o "$CACHE/caster-sums-$CTAG.txt"; then
      [ "$(tr -d '\r' < "$CACHE/caster-sums-$CTAG.txt" | grep ' WorshipCaster-mac.zip$' | cut -d' ' -f1)" = "$(shasum -a 256 "$CMZ.part" | cut -d' ' -f1)" ] || { echo "✗ 예배송출 맥 파일 확인값이 맞지 않습니다"; rm -f "$CMZ.part"; exit 1; }
      mv "$CMZ.part" "$CMZ"
    else rm -f "$CMZ.part"; echo "⚠️  예배송출 공개 릴리스를 받지 못했습니다 (이 맥에 깔린 앱을 찾아봅니다)"; fi
  fi
  if [ -n "$CTAG" ] && [ -f "$CMZ" ]; then
    ditto -x -k "$CMZ" "$CX"
    caster_app="$(find "$CX" -maxdepth 2 -name '*.app' -not -path '*__MACOSX*' | head -1)"
  fi
fi
if [ -z "$caster_app" ]; then
  for c in "${CASTER_APP:-}" "$HOME/Applications/라온예배송출.app" "$HOME/Applications/예배송출.app"; do
    if [ -n "$c" ] && [ -d "$c" ]; then caster_app="$c"; break; fi
  done
fi
if [ -n "$caster_app" ] && [ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$caster_app/Contents/Info.plist" 2>/dev/null)" != "$CASTER_ID" ]; then
  echo "⚠️  예배송출 앱이 아닙니다 (식별자가 다름): $caster_app"; caster_app=""
fi
if [ -n "$caster_app" ]; then
  CNAME="$(basename "$caster_app")"
  echo "▶ 예배송출 ($CNAME $(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$caster_app/Contents/Info.plist" 2>/dev/null))"
  ditto "$caster_app" "$WORK/apps/$CNAME"
  rm -rf "$WORK/apps/$CNAME/Contents/Resources/app/data" # 앱 안에 남은 자료가 있으면 빼기 (원래 자료는 앱 밖에 저장)
else echo "⚠️  예배송출을 받지 못했고 이 맥에도 없어 빼고 만듭니다"; fi
rm -rf "$CX"

# 설교 쇼츠 제작 · HWP/PDF 변환기: 이 맥의 폴더(개인 영상·작업 파일이 섞여 있음)가 아니라 공개 저장소의 원본을 받아 넣는다
fetch_src() { # 저장소 참조 대상폴더
  local tmp; tmp="$(mktemp -d)"
  curl -sfL "https://codeload.github.com/$1/tar.gz/$2" -o "$tmp/src.tgz" || { rm -rf "$tmp"; return 1; }
  mkdir -p "$3" && tar -xzf "$tmp/src.tgz" -C "$3" --strip-components 1; local r=$?; rm -rf "$tmp"; return $r
}
SHORTS_REPO="raon-easypaster/sermon-shorts-maker"
SHORTS_TAG="$(gh release view -R "$SHORTS_REPO" --json tagName -q .tagName 2>/dev/null || curl -sfL "https://api.github.com/repos/$SHORTS_REPO/releases/latest" | python3 -c 'import json,sys;print(json.load(sys.stdin)["tag_name"])')"
echo "▶ 설교 쇼츠 제작 ($SHORTS_TAG, 공개 저장소)"
fetch_src "$SHORTS_REPO" "refs/tags/$SHORTS_TAG" "$WORK/apps/sermon-shorts-maker" || { echo "설교 쇼츠 제작을 받지 못했습니다"; exit 1; }
echo "▶ HWP/PDF 변환기 (공개 저장소)"
. "$HUB/installer/pins.sh"
fetch_src "$HWP_REPO" "$HWP_COMMIT" "$WORK/apps/hwp-pdf-to-markdown" || { echo "HWP/PDF 변환기를 받지 못했습니다"; exit 1; }

cp "$HUB/installer/install.sh" "$WORK/설치하기.command"
chmod +x "$WORK/설치하기.command"
cat > "$WORK/읽어 주세요.txt" <<'TXT'
라온 교회 올인원 설치 방법

1. 이 폴더의 '설치하기.command'를 두 번 누릅니다.
   처음 한 번은 "열 수 없습니다"(또는 "확인할 수 없습니다") 경고가 뜹니다.
   유료 인증을 받지 않은 무료 프로그램이라 그렇습니다. [완료]를 누르세요. ([휴지통으로 이동]은 누르지 마세요.)
   그다음 화면 왼쪽 위 사과 메뉴 → 시스템 설정 → 개인정보 보호 및 보안으로 갑니다.
   아래로 내리면 '설치하기.command'가 차단되었다는 안내 옆에 [그래도 열기]가 있습니다.
   [그래도 열기]를 누르고, 맥 로그인 암호(또는 지문)를 넣은 뒤 한 번 더 [그래도 열기]를 누릅니다.
   (맥OS 14 소노마 이하에서는 오른쪽 버튼 → 열기 → 다시 [열기]로도 됩니다.)
2. 터미널 창이 열리고 몇 분 동안 설치가 진행됩니다. 인터넷 연결이 필요합니다.
3. 끝나면 바탕화면에 '라온 교회 올인원'이 생기고 자동으로 열립니다.

설치되는 것
- 라온 교회 올인원 (~/교회 올인원) · 이번 주 예배 준비 화면
- 예배송출 (~/Applications/라온예배송출.app) · 자막·콘티 송출
- PraiseFlow 찬양 큐레이터 (~/Documents) · 찬양 추천
- 설교 쇼츠 제작 (~/Applications/sermon-shorts-maker) · 설교 영상으로 쇼츠 만들기
- HWP/PDF 변환기 (~/Applications/hwp-pdf-to-markdown) · 한글·PDF 문서를 글로 바꾸기 (맥에 들어 있는 파이썬 사용)
- Node.js (컴퓨터에 없을 때만, ~/.local/node)

이미 설치된 컴퓨터에서 다시 실행하면 라온 교회 올인원 프로그램만 새 것으로 바뀌고,
입력해 둔 교회 자료와 예배송출·PraiseFlow·설교 쇼츠 제작·HWP 변환기는 그대로 둡니다.
설치 자체에는 관리자 암호가 필요 없습니다.

찬양 추천은 PraiseFlow 오른쪽 위 'AI 연결'에서 Claude 구독, ChatGPT 구독,
Gemini API 키 중 하나를 연결해야 쓸 수 있습니다.
설교 후 자료(인포그래픽·카드뉴스·주보 요약·나눔지·묵상·가정예배지 등, 예배 화면 '설교 후 자료' 탭)는
이 맥에 Claude Code 또는 Codex가 설치·로그인되어 있어야 만들 수 있습니다.
성도 명부·재정·행정(일정·회의록·봉사·증명서)도 위 메뉴에서 씁니다. 이 자료는 AI나 인터넷으로 보내지 않습니다.
회의 녹음을 받아 적으려면 행정 → 회의록 → '녹취 준비'를 먼저 해 주세요(맥은 brew install whisper-cpp).
자세한 사용법은 프로그램 위 메뉴 '사용설명서'에 있습니다.
문의: 카카오 오픈채팅 https://open.kakao.com/o/gSkET2Wi

후원 안내
라온 교회 올인원은 자율 후원으로 운영됩니다. 후원은 부담을 갖지 않으셔도 됩니다. 무료로 사용하셔도 괜찮습니다.
카카오뱅크 3333-01-9034483 (이광복)
TXT

mkdir -p "$OUT"
ZIP="$OUT/교회올인원-설치-$STAMP.zip"
rm -f "$ZIP"
(cd "$(dirname "$WORK")" && ditto -c -k --sequesterRsrc --keepParent "교회올인원-설치" "$ZIP")
rm -rf "$(dirname "$WORK")"
echo "✓ 설치 묶음: $ZIP ($(du -h "$ZIP" | cut -f1))"
