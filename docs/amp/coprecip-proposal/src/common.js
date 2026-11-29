// 외함 그림 한 개를 만든다. w = 폭(px). 화면 안은 hmi.html 을 그대로 줄여 넣는다.
function ampBox(w, style){
  const k = (w*0.84 - w*0.03) / 800;
  return `<div class="ampbox" style="--w:${w}px;--k:${k};${style||''}">
    <i class="sc"></i><i class="sc"></i><i class="sc"></i><i class="sc"></i>
    <div class="bezel"><iframe src="hmi.html" scrolling="no"></iframe></div>
    <div class="plate"><div class="name">AMP 공침반응기<small>제어·데이터 수집 모듈</small></div><div class="leds"><b></b><b></b><b></b></div></div>
    <div class="glands"><u></u><u></u><u></u><u></u></div></div>`;
}
// 신호선: 점선 곡선 + 양 끝 점
function wire(x1,y1,x2,y2,bend){
  const mx=(x1+x2)/2, my=(y1+y2)/2 + (bend||0);
  return `<path d="M${x1} ${y1} Q${mx} ${my} ${x2} ${y2}" fill="none" stroke="#041018" stroke-width="7" stroke-linecap="round" opacity=".55"/>
  <path d="M${x1} ${y1} Q${mx} ${my} ${x2} ${y2}" fill="none" stroke="#22C3E6" stroke-width="3.5" stroke-dasharray="10 7" stroke-linecap="round"/>
  <circle cx="${x2}" cy="${y2}" r="9" fill="#22C3E6" stroke="#fff" stroke-width="3"/>`;
}
function dot(x,y){return `<circle cx="${x}" cy="${y}" r="9" fill="#22C3E6" stroke="#fff" stroke-width="3"/>`}
