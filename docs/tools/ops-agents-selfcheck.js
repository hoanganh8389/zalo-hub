/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 *
 * PHASE-0.128 S128-U4/U5 — browser selfcheck of the cell dashboard "Điều phối" (READ-ONLY, GET only).
 * [2026-10-23 12:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U4/U5 — new file.
 *
 * CHẠY Ở: dashboard cell đã đăng nhập, trang /ops?view=jobs (thêm &tenant=<key> nếu muốn lọc một domain) HOẶC /ops/job/<job_id>.
 *   DevTools ▸ Console ▸ dán toàn bộ file ▸ Enter.
 * Kiểm:
 *   U4  GET /api/ops/clients (danh sách domain) · GET /api/ops/requests?date= (yêu cầu nhận về, job-request@1 theo lượt) · ô chọn Domain + bảng "Yêu cầu nhận về" trên trang
 *   U5  (chỉ khi đang ở /ops/job/<id>) GET /api/ops/job/<id>: budget {limit, spent, by_step} · stop (mã + link cấu hình) · khung lỗi + nút "Chạy lại từ bước…" ·
 *       GET /api/ops/job/<id>/calls?turn= của lần chạy đầu có trace · robot agent theo vai ở mỗi bước
 * KHÔNG gọi POST (nút "Chạy lại" chỉ kiểm là có trên trang). Không in domain, số, nội dung câu, token; chỉ đếm và mã.
 */
( async () => {
	const ARTIFACT = 'zalo-hub/docs/tools/ops-agents-selfcheck.js';
	const rows = [];
	const add = ( group, check, pass, detail = '' ) => rows.push( { group, check, result: pass === null ? 'SKIP' : pass ? 'PASS' : 'FAIL', detail: String( detail ).slice( 0, 140 ) } );
	const get = async ( path ) => {
		try {
			const r = await fetch( path, { credentials: 'same-origin' } );
			return { status: r.status, data: await r.json().catch( () => ( {} ) ) };
		} catch {
			return { status: 0, data: {} };
		}
	};
	const today = new Date().toISOString().slice( 0, 10 );
	const url = new URL( location.href );

	// U4 — clients + requests
	const cl = await get( '/api/ops/clients' );
	add( 'U4', 'GET /api/ops/clients', cl.status === 200 && Array.isArray( cl.data.clients ), `HTTP ${ cl.status } · ${ ( cl.data.clients || [] ).length } tenant · ${ ( cl.data.clients || [] ).filter( ( c ) => c.domain ).length } có domain` );
	const tenant = url.searchParams.get( 'tenant' ) || '';
	const rq = await get( `/api/ops/requests?date=${ url.searchParams.get( 'date' ) || today }${ tenant ? `&tenant=${ encodeURIComponent( tenant ) }` : '' }` );
	add( 'U4', 'GET /api/ops/requests', rq.status === 200 && typeof rq.data.total === 'number', `HTTP ${ rq.status } · ${ rq.data.total ?? '—' } yêu cầu · loại: ${ Object.entries( rq.data.by_kind || {} ).map( ( [ k, v ] ) => `${ k} ${ v }` ).join( ', ' ) || '—' }` );
	const words = JSON.stringify( rq.data.requests || [] );
	add( 'U4', 'requests không chứa câu chữ của khách', ! /"(text|message|content)"\s*:/.test( words ), 'chỉ loại · đường · độ dài · token' );
	if ( url.pathname === '/ops' && ( url.searchParams.get( 'view' ) || '' ) === 'jobs' ) {
		add( 'U4', 'ô chọn Domain trên trang', !! document.querySelector( '[data-ops="domain-select"]' ), '' );
		add( 'U4', 'bảng "Yêu cầu nhận về"', rq.data.total > 0 ? !! document.querySelector( '[data-ops="requests-table"]' ) : null, rq.data.total > 0 ? '' : 'ngày này chưa có yêu cầu (SKIP)' );
	} else add( 'U4', 'giao diện Việc hôm nay', null, 'mở /ops?view=jobs để kiểm phần giao diện' );

	// [2026-10-23 08:05 PM Johnny Chu - Chu Hoàng Anh] R-AGENT-ICON — the robot on every Điều phối surface that shows an agent
	const view = url.searchParams.get( 'view' ) || '';
	const bots = ( sel ) => document.querySelectorAll( `${ sel } svg[data-agent]` ).length;
	if ( url.pathname === '/ops' && view === 'workers' ) add( 'ICON', 'tab ⑦ Worker: robot cho đủ 8 vai', bots( '[data-ops="workers-table"]' ) >= 8, `${ bots( '[data-ops="workers-table"]' ) } robot` );
	else if ( url.pathname === '/ops' && view === 'registry' ) add( 'ICON', 'tab ⑥ Registry: cột "Agent làm"', bots( '[data-ops="registry-table"]' ) > 0, `${ bots( '[data-ops="registry-table"]' ) } robot` );
	else if ( url.pathname === '/ops' && view === 'jobs' ) add( 'ICON', 'Việc hôm nay: đội agent mỗi việc', document.querySelectorAll( '[data-ops="jobs-table"] tbody tr' ).length ? bots( '[data-ops="jobs-table"]' ) > 0 : null, `${ bots( '[data-ops="jobs-table"]' ) } robot` );
	if ( /^\/ops\/job\//.test( url.pathname ) ) add( 'ICON', 'DAG: robot ở mỗi nút', bots( '[data-ops="dag"]' ) >= document.querySelectorAll( '[data-ops-dag-node]' ).length, `${ bots( '[data-ops="dag"]' ) } robot / ${ document.querySelectorAll( '[data-ops-dag-node]' ).length } nút` );

	// U5 — one job
	const m = url.pathname.match( /^\/ops\/job\/(job_[0-9A-Za-z_]+)/ );
	if ( ! m ) add( 'U5', 'trang một việc', null, 'mở /ops/job/<job_id> để kiểm phần này' );
	else {
		const id = m[ 1 ];
		const j = await get( `/api/ops/job/${ id }` );
		add( 'U5', 'GET /api/ops/job/<id>', j.status === 200, `HTTP ${ j.status }` );
		const b = j.data.budget;
		add( 'U5', 'budget {limit, spent, by_step}', !! b && typeof b.spent === 'number' && typeof b.by_step === 'object', b ? `đã dùng ${ b.spent } / ${ b.limit ?? '—' }` : 'không có (cell chưa có bản S128-U5)' );
		add( 'U5', 'khung token theo bước', !! document.querySelector( '[data-ops="budget"]' ), '' );
		if ( j.data.stop ) {
			add( 'U5', 'stop có mã + giải thích', !! ( j.data.stop.code && j.data.stop.title ), j.data.stop.code );
			add( 'U5', 'khung lỗi trên trang', !! document.querySelector( `[data-ops="stop"][data-code="${ j.data.stop.code }"]` ), '' );
			add( 'U5', 'link cấu hình theo mã', j.data.stop.links.length > 0 || j.data.stop.code === 'steps_unmet' || j.data.stop.code === 'runner_stuck' || j.data.stop.code === 'context_insufficient', j.data.stop.links.map( ( l ) => l.href ).join( ' · ' ) || 'mã này không có trang cấu hình' );
		} else add( 'U5', 'stop', null, 'việc không dừng vì lỗi (SKIP)' );
		const finished = [ 'completed_partial', 'failed', 'cancelled' ].includes( j.data.status );
		add( 'U5', 'nút "Chạy lại từ bước…"', finished ? !! [ ...document.querySelectorAll( 'button' ) ].find( ( x ) => /Chạy lại từ bước/.test( x.textContent || '' ) ) : null, finished ? '' : `trạng thái ${ j.data.status } — chỉ việc đã kết thúc mới chạy lại (SKIP)` );
		const att = ( j.data.steps || [] ).flatMap( ( s ) => s.trace || [] ).find( ( a ) => a.turn_id );
		if ( att ) {
			const c = await get( `/api/ops/job/${ id }/calls?turn=${ att.turn_id }` );
			add( 'U5', 'GET /calls?turn= (từng lượt model)', c.status === 200 && Array.isArray( c.data.calls ), `HTTP ${ c.status } · ${ ( c.data.calls || [] ).length } lượt · vào ${ ( c.data.calls || [] ).reduce( ( n, x ) => n + x.tokens_in, 0 ) }` );
		} else add( 'U5', 'GET /calls?turn=', null, 'chưa có lần chạy nào có trace' );
		add( 'U5', 'robot agent theo vai', document.querySelectorAll( '[data-ops-step] svg[role="img"]' ).length >= ( j.data.steps || [] ).length - 0, `${ document.querySelectorAll( '[data-ops-step] svg[role="img"]' ).length } robot / ${ ( j.data.steps || [] ).length } bước` );
		// [2026-10-23 10:41 PM Johnny Chu - Chu Hoàng Anh] S128-U5 — the tool bar of mockup §B (no click: cancel is a write)
		add( 'U5', 'thanh công cụ (huỷ · lượt gốc · lệnh trace)', !! document.querySelector( '[data-ops="job-toolbar"] [data-ops="job-trace-cmd"]' ), `lượt gốc: ${ j.data.origin_turn_id ? 'có' : 'không tìm được' } · nút huỷ: ${ document.querySelector( '[data-ops="job-cancel"]' ) ? 'có (việc đang chạy)' : 'ẩn (việc đã kết thúc)' }` );
		const stoppedNoRun = ( j.data.steps || [] ).filter( ( s ) => s.stopped_before_run );
		add( 'U5', 'bước dừng trước khi chạy nói rõ lý do', stoppedNoRun.length ? ! /migration 058/.test( document.body.innerText ) : null, stoppedNoRun.length ? `${ stoppedNoRun.length } bước` : 'không có (SKIP)' );
	}
	console.table( rows );
	const failed = rows.filter( ( r ) => r.result === 'FAIL' ).length;
	const skipped = rows.filter( ( r ) => r.result === 'SKIP' ).length;
	console.log( `[claude-handoff] phase=PHASE-0.128 task=S128-U4/U5 surface=${ url.pathname } artifact=${ ARTIFACT } failed=${ failed } skipped=${ skipped }` );
} )();
