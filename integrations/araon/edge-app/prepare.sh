#!/bin/bash
# 아라온실 엣지 앱 묶음 준비 — 공식 Node.js 예제에서 프레임워크와 빌드 스크립트를 복사하고
# 브리지(lib/)를 넣는다. 아라온실 원본은 저장소에 넣지 않는다(BSD-3, 시설원예연구소).
#
#   ./prepare.sh /경로/AGEdgeServer/workspace/ag.example.nodejs
#   cd build && npm install && ./build.sh ai.culiver.farm365-0.1.0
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
cp "$here/manifest.json" "$here/index.js" "$here/package.json" "$out/"
cp -r "$here/services" "$out/"
cp -r "$here/../lib" "$out/lib"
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
echo "다음: cd \"$out\" && npm install && ./build.sh ai.culiver.farm365-0.1.0"
