-- 마이그레이션(mode 칸 추가) **뒤에** 도는 자료 — mode 값을 채운다.
update field_risk_judgements set mode = '자동'
 where tank_id = '10000000-0000-0000-0000-000000000003' and ts = '2026-11-05 01:00+09';
update field_risk_judgements set mode = '권고(농가 승인 필요)'
 where tank_id = '10000000-0000-0000-0000-000000000003' and ts = '2026-11-05 02:00+09';
update field_risk_judgements set mode = '안전정지'
 where tank_id = '10000000-0000-0000-0000-000000000003' and ts = '2026-11-05 03:00+09';
update field_risk_judgements set mode = '자동'
 where tank_id = '10000000-0000-0000-0000-000000000004' and ts = '2026-11-06 02:00+09';
