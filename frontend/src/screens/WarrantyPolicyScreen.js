import React, { useEffect, useState } from 'react'
import axios from 'axios'
import { Link } from 'react-router-dom'

// Giá trị dự phòng khi chưa tải được cấu hình từ server (backend/config/returnPolicy.js)
const DEFAULT_POLICY = {
  returnDays: 7,
  feeSealed: 0,
  feeOpened: 20,
  feeScratch: 10,
  feePerAccessory: 2,
  refundDays: '3 đến 7',
  inspectDays: '1 đến 3',
  repairDays: 15,
}

const sectionStyle = {
  background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)',
  borderRadius: 14, padding: 24, marginBottom: 20,
}

const Section = ({ icon, title, children }) => (
  <div style={sectionStyle}>
    <h5 style={{ color: '#85C9CB', fontWeight: 700, marginBottom: 14 }}>
      <i className={`${icon} me-2`}></i>{title}
    </h5>
    <div style={{ color: '#d0d3dd', fontSize: 14, lineHeight: 1.8 }}>
      {children}
    </div>
  </div>
)

const Faq = ({ q, children }) => (
  <div style={{ border: '1px solid rgba(133,201,203,0.25)', borderRadius: 10, marginBottom: 12, overflow: 'hidden' }}>
    <div style={{ display: 'flex', gap: 10, padding: '10px 14px', background: 'rgba(133,201,203,0.14)', color: '#85C9CB', fontWeight: 700, fontSize: 15 }}>
      <span>Hỏi:</span>
      <span>{q}</span>
    </div>
    <div style={{ display: 'flex', gap: 10, padding: '10px 14px' }}>
      <span style={{ fontWeight: 700, color: '#ffffff' }}>Đáp:</span>
      <span>{children}</span>
    </div>
  </div>
)

const cellStyle = { border: '1px solid rgba(255,255,255,0.12)', padding: '8px 10px', verticalAlign: 'top' }

const Table = ({ head, rows }) => (
  <div style={{ overflowX: 'auto' }}>
    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
      <thead>
        <tr>{head.map((h) => <th key={h} style={{ ...cellStyle, color: '#85C9CB', textAlign: 'left' }}>{h}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r[0]}>{r.map((c, i) => <td key={i} style={cellStyle}>{c}</td>)}</tr>
        ))}
      </tbody>
    </table>
  </div>
)

const WarrantyPolicyScreen = () => {
  const [POLICY, setPolicy] = useState(DEFAULT_POLICY)

  useEffect(() => {
    axios.get('/api/returns/policy').then(({ data }) => setPolicy({ ...DEFAULT_POLICY, ...data.policy })).catch(() => {})
  }, [])

  return (
    <div style={{ maxWidth: 760, margin: '0 auto' }}>
      <h2 style={{ color: '#ffffff', fontWeight: 700, marginBottom: 8 }}>
        <i className='fas fa-shield-alt me-2' style={{ color: '#85C9CB' }}></i>
        Chính sách bảo hành và đổi trả
      </h2>
      <p style={{ color: '#8a8fa3', fontSize: 14, marginBottom: 24 }}>
        Áp dụng cho tất cả sản phẩm điện thoại chính hãng được bán tại HariShop.
      </p>

      <Section icon='fas fa-users' title='1. Đối tượng áp dụng'>
        <ul style={{ paddingLeft: 20, marginBottom: 0 }}>
          <li>Khách hàng mua sản phẩm tại HariShop và có đơn hàng hợp lệ trong hệ thống.</li>
          <li>Thời hạn bảo hành tính riêng cho từng sản phẩm, xem tại trang chi tiết sản phẩm hoặc mục "Tra cứu bảo hành", thường từ 12 đến 24 tháng tùy dòng máy.</li>
          <li>HariShop không bán gói bảo hành mở rộng. Quyền lợi bảo hành chỉ gồm thời hạn ghi trên sản phẩm.</li>
        </ul>
      </Section>

      <Section icon='fas fa-calendar-check' title='2. Thời điểm bắt đầu tính'>
        <p>
          Thời hạn bảo hành và thời hạn đổi trả đều tính từ <strong>ngày giao hàng thành công</strong>, theo ngày hệ thống ghi nhận khi đơn vị vận chuyển xác nhận giao hàng. Ngày đặt hàng và ngày thanh toán không được dùng để tính.
        </p>
        <p style={{ marginBottom: 0 }}>
          Bạn tra cứu ngày hết hạn tại trang{' '}
          <Link to='/bao-hanh' style={{ color: '#85C9CB' }}>Tra cứu bảo hành</Link>, nhập mã đơn hàng và số điện thoại đã đặt.
        </p>
      </Section>

      <Section icon='fas fa-undo' title={`3. Đổi trả trong ${POLICY.returnDays} ngày đầu`}>
        <Table
          head={['Trường hợp', 'Cách xử lý', 'Phí']}
          rows={[
            ['Máy lỗi do nhà sản xuất, giao sai mẫu hoặc sai màu, hỏng trong quá trình vận chuyển', 'Đổi máy mới cùng loại. Hết hàng thì hoàn tiền toàn bộ', 'Không mất phí, HariShop chịu cước vận chuyển hai chiều'],
            ['Đổi ý, máy còn nguyên seal và chưa kích hoạt', 'Hoàn tiền', `Trừ ${POLICY.feeSealed}% giá máy, khách chịu cước gửi về`],
            ['Đổi ý, máy đã khui hộp hoặc kích hoạt, ngoại hình nguyên vẹn', 'Hoàn tiền sau khi kiểm tra', `Trừ ${POLICY.feeOpened}% giá máy, khách chịu cước gửi về`],
          ]}
        />
        <ul style={{ paddingLeft: 20, margin: '14px 0 0' }}>
          <li>Máy trầy xước nhẹ trừ thêm {POLICY.feeScratch}% giá máy. Máy cấn móp, cong khung hoặc có dấu hiệu vào nước không được đổi ý.</li>
          <li>Thiếu phụ kiện hoặc quà tặng kèm trừ {POLICY.feePerAccessory}% giá máy cho mỗi món, hoặc theo giá trị thực nếu món đó có giá cao hơn.</li>
          <li>Hộp, tem, phụ kiện và hóa đơn phải còn đủ. Số IMEI hoặc serial trên máy phải khớp với đơn hàng.</li>
          <li>Máy phải đăng xuất khỏi iCloud, tài khoản Google, Mi Account hoặc tài khoản tương tự trước khi gửi.</li>
          <li>Hoàn tiền được xử lý trong {POLICY.refundDays} ngày làm việc sau khi HariShop nhận và kiểm tra máy, theo hình thức thanh toán ban đầu.</li>
        </ul>
      </Section>

      <Section icon='fas fa-check-circle' title='4. Phạm vi được bảo hành'>
        <ul style={{ paddingLeft: 20, marginBottom: 0 }}>
          <li>Lỗi phần cứng do nhà sản xuất khi dùng bình thường (lỗi màn hình, pin chai bất thường sớm, lỗi mainboard, lỗi camera, cổng sạc...).</li>
          <li>Lỗi phần mềm gốc của máy, không do cài phần mềm bên thứ ba hoặc can thiệp hệ điều hành.</li>
          <li>Máy không lên nguồn, tự khởi động lại, treo logo mà không do rơi vỡ hoặc vào nước.</li>
          <li>Sau {POLICY.returnDays} ngày đầu, máy lỗi được sửa chữa hoặc thay linh kiện miễn phí. Nếu không khắc phục được, HariShop đổi máy cùng loại theo chính sách của nhà sản xuất.</li>
          <li>Linh kiện được thay có thời hạn bảo hành tính lại từ ngày thay. Máy được đổi mới có thời hạn bảo hành tính lại từ ngày đổi.</li>
        </ul>
      </Section>

      <Section icon='fas fa-times-circle' title='5. Trường hợp không được bảo hành miễn phí'>
        <ul style={{ paddingLeft: 20, marginBottom: 0 }}>
          <li>Sản phẩm đã hết thời hạn bảo hành theo tra cứu trên hệ thống.</li>
          <li>Hư hỏng do rơi vỡ, va đập, cong vênh, vào nước hoặc ẩm, trừ dòng máy có chuẩn kháng nước và hư hỏng đúng theo điều kiện chuẩn đó.</li>
          <li>Màn hình nứt, vỡ, hở sáng do tác động ngoại lực.</li>
          <li>Máy đã bị tháo mở, sửa chữa hoặc thay linh kiện tại nơi không phải HariShop hoặc trung tâm bảo hành ủy quyền.</li>
          <li>Tem hoặc seal bảo hành bị rách, mất hoặc có dấu hiệu chỉnh sửa.</li>
          <li>Số IMEI hoặc serial trên máy không khớp với đơn hàng.</li>
          <li>Hư hỏng do thiên tai, hỏa hoạn hoặc nguyên nhân bất khả kháng.</li>
          <li>Hao mòn tự nhiên (trầy xước ngoại quan, pin chai do dùng lâu trong giới hạn của nhà sản xuất).</li>
          <li>Hư hỏng do ứng dụng bên thứ ba hoặc do người dùng can thiệp hệ điều hành.</li>
        </ul>
        <p style={{ margin: '12px 0 0' }}>
          Với các trường hợp này, HariShop báo giá sửa chữa trước. Bạn có quyền từ chối và nhận lại máy nguyên trạng.
        </p>
      </Section>

      <Section icon='fas fa-truck' title='6. Vận chuyển khi đổi trả và gửi bảo hành'>
        <Table
          head={['Trường hợp', 'Chiều gửi về HariShop', 'Chiều trả về khách']}
          rows={[
            [`Đổi trả vì lỗi, giao sai, hỏng khi vận chuyển (trong ${POLICY.returnDays} ngày)`, 'HariShop chịu. Khách gửi trước, HariShop hoàn lại cước khi nhận máy', 'HariShop chịu'],
            ['Đổi trả vì đổi ý', 'Khách chịu', 'Máy đủ điều kiện: hoàn tiền, không gửi trả. Máy không đủ điều kiện: khách chịu cước nhận lại'],
            [`Gửi bảo hành, sau ${POLICY.returnDays} ngày và còn thời hạn`, 'Khách chịu', 'HariShop chịu nếu lỗi thuộc phạm vi bảo hành'],
            ['Gửi bảo hành nhưng không thuộc phạm vi (mục 5)', 'Khách chịu', 'Khách chịu'],
          ]}
        />
        <ul style={{ paddingLeft: 20, margin: '14px 0 0' }}>
          <li>Khách ở gần có thể mang máy đến điểm tiếp nhận của HariShop, không mất cước vận chuyển.</li>
          <li>Khi gửi máy, hãy đóng gói chắc chắn trong hộp gốc kèm lớp chống sốc, quay video lúc đóng gói và niêm phong, đồng thời khai giá trị hàng hóa khi gửi để được đền bù nếu thất lạc hoặc hư hỏng.</li>
          <li>Máy hư hỏng hoặc thất lạc do đơn vị vận chuyển trong lúc khách tự gửi thì khiếu nại với đơn vị đó. HariShop hỗ trợ cung cấp giấy tờ cần thiết.</li>
          <li>Sau khi gửi, bạn nhập mã vận đơn vào yêu cầu để HariShop theo dõi và chuẩn bị tiếp nhận.</li>
        </ul>
      </Section>

      <Section icon='fas fa-list-ol' title='7. Quy trình yêu cầu đổi trả hoặc bảo hành'>
        <ol style={{ paddingLeft: 20, marginBottom: 0 }}>
          <li>Tra cứu tại trang <Link to='/bao-hanh' style={{ color: '#85C9CB' }}>Tra cứu bảo hành</Link> để xác nhận máy còn trong thời hạn.</li>
          <li>Vào chi tiết đơn hàng đã giao, bấm "Yêu cầu đổi trả hoặc bảo hành" và gửi yêu cầu trực tuyến: chọn máy, tick các tình trạng máy đang gặp (không lên nguồn, vỡ màn hình, vào nước, lỗi pin, lỗi camera...), mô tả thêm bằng lời, đính kèm ảnh hoặc video lỗi, và điền thông tin liên hệ (họ tên, số điện thoại, email, địa chỉ nhận hàng, khung giờ tiện liên hệ).</li>
          <li>HariShop liên hệ xác nhận và hướng dẫn cách gửi máy. Các mục bạn tick chỉ để phân loại ban đầu, kết quả cuối cùng dựa trên kiểm tra thực tế. Theo dõi tiến trình tại <Link to='/my-returns' style={{ color: '#85C9CB' }}>Yêu cầu của tôi</Link>.</li>
          <li>Bạn mang máy đến điểm tiếp nhận hoặc gửi theo mục 6, kèm mã đơn hàng.</li>
          <li>Nhân viên kỹ thuật kiểm tra và lập biên bản trong {POLICY.inspectDays} ngày làm việc kể từ khi nhận máy. Lỗi cần hãng thẩm định thì thời gian chờ tối đa {POLICY.repairDays} ngày, bạn được thông báo mỗi khi có thay đổi.</li>
          <li>Đủ điều kiện: HariShop chịu trách nhiệm sửa chữa, thay thế linh kiện, đổi máy hoặc hoàn tiền miễn phí theo mục 3 và 4. Không đủ điều kiện: HariShop báo giá và chỉ tiến hành khi bạn đồng ý.</li>
        </ol>
      </Section>

      <Section icon='fas fa-circle-question' title='8. Câu hỏi thường gặp'>
        <Faq q='Mất hóa đơn hoặc không nhớ mã đơn hàng thì có được bảo hành không?'>
          Có. Hệ thống lưu đơn hàng theo số điện thoại đặt hàng, bạn chỉ cần cung cấp đúng số điện thoại và thông tin sản phẩm để đối chiếu.
        </Faq>
        <Faq q='Mua hộ người khác, số điện thoại trên đơn không phải của người dùng máy thì sao?'>
          Vẫn tra cứu được. Hệ thống xác minh theo số điện thoại dùng lúc đặt hàng, người mang máy đi bảo hành không cần đứng tên đơn.
        </Faq>
        <Faq q='Tôi tick sai hoặc quên tick một tình trạng thì có bị từ chối không?'>
          Không. Kết quả dựa trên kiểm tra thực tế tại cửa hàng. Bạn nên khai đúng để tiết kiệm thời gian xử lý.
        </Faq>
        <Faq q='Bảo hành có mất phí không?'>
          Miễn phí nếu lỗi thuộc phạm vi ở mục 4. Các trường hợp ở mục 5 được báo giá trước khi thực hiện.
        </Faq>
      </Section>

      <p style={{ color: '#8a8fa3', fontSize: 13, textAlign: 'center' }}>
        Chính sách có thể được cập nhật theo từng thời kỳ. Mọi thắc mắc vui lòng liên hệ đội ngũ hỗ trợ của HariShop.
      </p>
    </div>
  )
}

export default WarrantyPolicyScreen