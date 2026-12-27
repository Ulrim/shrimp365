#!/bin/bash
# 아라온실 엣지 앱 묶음 준비 — 공식 Node.js 예제에서 프레임워크와 빌드 스크립트를 복사하고
# 브리지(lib/)를 넣는다. 아라온실 원본은 저장소에 넣지 않는다(BSD-3, 시설원예연구소).
#
#   ./prepare.sh /경로/AGEdgeServer/workspace/ag.example.nodejs
#   cd build && npm ci && ./build.sh ai.culiver.farm365-<버전>
set -eu
sdk="${1:-}"
if [ -z "$sdk" ] || [ ! -f "$sdk/frameworks/service.js" ] || [ ! -f "$sdk/build.sh" ]; then
  echo "usage: ./prepare.sh <ag.example.nodejs 폴더>   (frameworks/service.js 와 build.sh 가 있어야 합니다)"
  exit 1
fi
here="$(cd "$(dirname "$0")" && pwd)"
out="$here/build"
rm -rf "$out"
mkdir -p "$out/storage"
# package-lock.json 을 함께 넣는다 — 묶을 때마다 그날의 최신 의존성이 들어가지 않고, 저장소에 적힌 판 그대로 설치된다(npm ci).
if [ ! -f "$here/package-lock.json" ]; then
  echo "edge-app/package-lock.json 이 없습니다. 잠금 파일 없이 묶지 않습니다."
  exit 1
fi
cp "$here/manifest.json" "$here/index.js" "$here/package.json" "$here/package-lock.json" "$out/"
cp -r "$here/services" "$out/"
cp -r "$here/../lib" "$out/lib"
# 설정 화면(www/)과, 화면이 쓰는 아라온실 UI 툴킷(앱에 함께 넣는다).
if [ ! -d "$sdk/www/toolkits" ]; then
  echo "예제 폴더에 www/toolkits 가 없습니다. 설정 화면이 열리지 않으므로 묶지 않습니다."
  exit 1
fi
cp -r "$here/www" "$out/www"
cp -r "$sdk/www/toolkits" "$out/www/toolkits"
# 툴킷 CSS 첫 줄은 글꼴(Pretendard)을 CDN 에서 @import 한다. 인터넷이 없는 현장 태블릿에서는 그 요청이
# 끝날 때까지 화면이 그려지지 않는다 — 복사본에서만 그 줄을 뺀다(화면은 system-ui 글꼴로 대신한다).
for css in "$out/www/toolkits/css/"*.css; do
  [ -f "$css" ] || continue
  sed -E 's#@import[[:space:]]*(url\()?[[:space:]]*["'"'"']?https?://[^;]*;##g' "$css" > "$css.tmp" && mv "$css.tmp" "$css"
done
if grep -rqsE '@import[^;]*https?://' "$out/www/toolkits/css"; then
  echo "툴킷 CSS 에 외부 @import 가 남았습니다. prepare.sh 의 sed 를 확인하세요."
  exit 1
fi
cp -r "$sdk/frameworks" "$out/frameworks"
cp "$sdk/build.sh" "$out/build.sh"
[ -f "$sdk/build.bat" ] && cp "$sdk/build.bat" "$out/build.bat"
# 쓰지 않는 SQLite 도우미는 뺀다(better-sqlite3 없이 묶기 위해).
rm -f "$out/frameworks/database.js"
# BSD-3: 배포 묶음에 시설원예연구소 저작권 고지를 함께 넣는다(build.sh 는 storage/ 를 묶음에 넣는다).
mkdir -p "$out/storage/licenses"
for f in LICENSE ../../LICENSE; do [ -f "$sdk/$f" ] && cp "$sdk/$f" "$out/storage/licenses/araon-frameworks-LICENSE.txt" && break; done
if [ ! -f "$out/storage/licenses/araon-frameworks-LICENSE.txt" ]; then
  echo "아라온실 LICENSE 를 찾지 못했습니다(예제 폴더 또는 AGEdgeServer/LICENSE). 저작권 고지 없이 묶을 수 없습니다."
  exit 1
fi
# 비밀이 아닌 매핑만 묶음에 넣는다. 기기 키(keys.json)는 설치 후 장비에서 직접 넣는다.
[ -f "$here/mapping.json" ] && cp "$here/mapping.json" "$out/storage/mapping.json"
chmod +x "$out/build.sh"
echo "준비 완료: $out"
# 묶음 이름의 버전은 manifest 에서 읽는다(lib/version.js 와 같은지는 시험이 확인한다).
version="$(sed -n 's/.*"version": *"\([0-9][0-9.]*\)".*/\1/p' "$here/manifest.json" | head -n 1)"
echo "다음: cd \"$out\" && npm ci && ./build.sh ai.culiver.farm365-${version}"
