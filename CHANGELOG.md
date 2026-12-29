# Nhật ký thay đổi

Mỗi lần phát hành, thêm một mục `## [x.y.z] — ngày` ở trên cùng. Nội dung mục đó hiện trong app
của người dùng ("Có gì mới"), nên viết ngắn. Trang tải trên GitHub lấy mô tả trong README.

## [0.18.0] — 2026-12-29
**Giao diện tối mới, đổi được màu nhấn. App tự tìm khúc quay đẹp, bỏ khúc run. Thêm dạng «Beauty, chỉ nhạc», 16 mẫu có sẵn và kho mẫu trên mạng. iPhone gửi được clip và nhận báo khi dựng xong.**

- **Source**: kéo để xem hết clip, để chuột vào clip thì xem trước, bấm × để bỏ clip không muốn dùng. File trong máy vẫn còn nguyên.
- **Chọn khúc quay kỹ hơn**: app đo độ run và đường lia của từng clip, lấy khúc êm và khúc lia đẹp, tránh khúc run. Clip run từ đầu tới cuối thì không dùng. Source cũ được đo lại một lần nên lượt dựng đầu lâu hơn.
- **Dạng «Beauty, chỉ nhạc»**: không giọng, không chữ, cảnh đổi đúng phách nhạc.
- **Mẫu học xong tự lưu và tự có tên**. Bấm chọn mẫu là đổi tên hay xoá được.
- **16 mẫu có sẵn**: Cảnh báo, Từng bước, So sánh, Mở hộp, Trước và sau, Phim sản phẩm…
- **Kho mẫu**: các mẫu nhiều người dùng trên CapCut và YouTube Shorts, xem thử rồi bấm học. Link mẫu CapCut dán vào cũng học được.
- **Giao diện mới**: nền tối, kính trong, trên cả máy tính và điện thoại. Đổi màu nhấn trong Cài đặt, mục Chung: xanh chanh, xanh lơ, cam, đỏ, bạc.
- **Gửi clip từ điện thoại** thẳng lên máy tính, rớt mạng thì gửi tiếp chỗ dở.
- **Báo về điện thoại khi dựng xong**: bật trong cửa sổ «Điện thoại» trên máy tính. Cần Tailscale ở cả hai máy.
- **Sửa lỗi**: bấm «Xem kịch bản» là mở ra đọc luôn, không phải bấm thêm lần nữa.

## [0.17.1] — 2026-12-28
**Nói rõ video nào có giọng đọc, video nào không.**

- Tên dạng mới: «Có giọng đọc» và «Chỉ nhạc và chữ».
- Bạn dặn về giọng đọc mà đang chọn dạng không có giọng thì app hỏi lại.
- Lỡ dựng không có giọng thì bấm «Dựng lại có giọng đọc».
- Hết đoạn đen ở cuối video.
- Video chỉ nhạc và chữ dài sát số giây bạn đặt hơn.

## [0.17.0] — 2026-12-28
**App có tên mới CUKCUK, logo mới, màu đỏ burgundy và trắng kem. Cả màn hình chỉ còn ba tấm: Source + Mẫu = Video.**

- **Ba tấm, làm từ trái sang phải**: thả thư mục clip, chọn mẫu bằng hình, ghi video nói về gì rồi bấm Dựng. App lo phần đầu, CapCut lo phần dựng.
- **Đã bỏ cho gọn**: timeline trong app, mục «Đã dựng», «Công cụ khác», Mẫu nhanh, kịch bản dạng bảng, dựng từ thư mục có kịch bản, kiểu edit. Dự án timeline cũ vẫn nằm nguyên trên máy.
- **Gửi clip mẫu là xong**: dán link TikTok, YouTube hoặc thả file. Học xong app tự lưu thành mẫu có hình của clip đó và dùng luôn, lần sau chỉ cần bấm chọn.
- **Dạng «Nhạc và chữ»**: cho clip beauty không cần giọng đọc. AI viết từng dòng chữ hoặc bạn tự ghi, chữ đổi đúng phách nhạc.
- **Dạng «Cắt livestream»**: đưa nguyên file live, app nghe hết rồi cắt những đoạn nói hay nhất thành từng video, giữ giọng thật, thêm tít, phụ đề, nhạc. Ghi muốn lấy đoạn nói về gì, hoặc để app tự chọn.
- **Tiếng động đỡ nhàm**: chọn theo câu đang nói, mỗi video một bộ khác, to đều nhau và vào đúng lúc cắt cảnh. Chọn được Nhiều, Ít hoặc Tắt.
- **Nhãn dán** trong kho CapCut được dán ở chỗ hợp lời. **Ảnh bìa** ghép khung hình đẹp nhất với tít, làm luôn trong lượt dựng, đặt làm bìa dự án CapCut và lưu thành file ảnh.
- **Tạo giọng CapCut đỡ phải bấm tay**: trượt thì app tự thử lại, xong thì trả chuột và cửa sổ bạn đang dùng, màn hình không tự tắt giữa chừng. CapCut đang mở dự án khác thì có nút «Đóng dự án đó, làm tiếp».
- **«Đưa lại sang CapCut»**: video dựng xong mà chưa sang được CapCut thì bấm nút này, không phải dựng lại.
- **Điện thoại** cũng ba tấm, cùng màu: học mẫu từ link, theo dõi từng video, xem và lưu ảnh bìa.
- **Ra lệnh từ Claude** dùng được cả hai dạng mới, tiếng động, nhãn dán và ảnh bìa.
- **Có luôn các phần sửa của bản dùng thử 0.16.0**: video dài đúng số giây đã đặt, xem và sửa kịch bản trước khi dựng, báo ở góc màn hình khi app cần bạn.
- Cài đặt, khoá API, mẫu đã học và kho nhạc giữ nguyên khi cập nhật.

## [0.16.0] — 2026-12-28
**Màn chính làm lại: lệnh dựng nằm gọn bên trái, từng video hiện bên phải. Lúc nào app cần bạn thì hiện khối vàng và báo ở góc màn hình.**

- **Thấy video trước khi dựng**: mỗi video là một khung dọc, có cảnh thật trong source và tít đúng kiểu chữ bạn chọn. Chủ đề từng video chọn hoặc ghi ngay trên đầu khung đó.
- **Nút «Dựng» luôn nằm trên màn hình**, không phải cuộn xuống tìm. Mẫu, chữ, nhạc, giọng, độ dài, ảnh AI gom thành 6 dòng «Cách dựng»; app giữ như lần trước, bấm vào dòng nào thì đổi dòng đó.
- **Xem kịch bản trước**: đọc từng bài, sửa lời ngay trên màn hình, hoặc cho AI viết lại riêng một bài.
- **Đang dựng**: từng khung cho biết video đó đến đâu, cả lượt còn khoảng mấy phút.
- **App cần bạn thì nói rõ**: khối vàng ghi việc cần làm, kèm thông báo ở góc màn hình khi bạn đang mở phần mềm khác.
- **«Cho app bấm lại»**: app chưa tự tạo được giọng trong CapCut thì bấm nút này, không phải dựng lại từ đầu. Trên điện thoại cũng có.
- **Dựng xong** có nút «Mở CapCut» và danh sách chỗ nên xem lại. Mục **«Đã dựng»** giữ các lượt cũ, bấm **«Dùng lại lệnh»** để sửa rồi dựng tiếp.
- **Công cụ khác** (thanh trên) gom Mẫu nhanh, dự án timeline, dựng theo clip mẫu, dựng từ thư mục có kịch bản, kịch bản dạng bảng, kiểu edit. Không bỏ chức năng nào.
- **Trang điện thoại làm lại** giống màn trên máy tính: thấy ảnh nhỏ của source, chọn chủ đề từng video, học mẫu mới từ link, theo dõi từng video.
- **Sửa lỗi video ngắn hơn số giây đã đặt** (đặt 40 giây mà ra 25 giây): app tính số chữ theo tốc độ đọc của giọng bạn chọn, viết xong thì đếm lại, bài nào lệch nhiều thì cho AI viết lại cho vừa.
- **Sửa lỗi app tự bấm giọng bị trượt khi CapCut vừa mở**: app chờ CapCut hiện xong mới bấm, trượt thì bấm lại. Đã bấm tạo giọng rồi thì không bấm lần hai, tránh trừ điểm hai lần.

## [0.15.0] — 2026-12-26
**Dựng từ 2 video trở lên thì chọn được chủ đề riêng cho từng video: video 1 nguyên nhân, video 2 tính năng, video 3 lý do…**

- **Chủ đề từng video**: chọn số video từ 2 trở lên là hiện mỗi video một hàng. Chọn chủ đề có sẵn (Nguyên nhân, Tính năng, Lý do, Cách xử lý, So sánh, Hiểu lầm hay gặp…), tự ghi, hoặc chọn rồi ghi rõ thêm. AI viết kịch bản video đó theo đúng chủ đề ấy: câu mở đầu, lời đọc, tít, lời kết và cảnh.
- **Hàng nào để trống** thì AI tự chọn góc kể cho video đó, không trùng với các video đã có chủ đề.
- **Xem kế hoạch** ghi rõ mỗi video đang theo chủ đề nào, để bạn đọc trước khi dựng.
- **Bớt thẻ chữ**: chủ đề nào source ít cảnh quay đúng (VD «Nguyên nhân» mà chỉ có cảnh hiện trường) thì app lấy cảnh gần nhất cùng câu chuyện, không để thẻ chữ nối nhau như trình chiếu. Kế hoạch và lưu ý ghi rõ ý nào dùng cảnh gần nhất để bạn thay cảnh nếu muốn. Chỉ thiếu một ý thì vẫn là một thẻ chữ như trước.
- **Tự viết một bài mà dựng nhiều video**: video 1 đọc đúng bài của bạn, từ video 2 chọn chủ đề để AI viết tiếp. **Thời sự** thì video 1 vẫn mở bằng đúng câu bạn ghi, lời sau đó theo chủ đề bạn chọn.
- Có ở màn ra lệnh trên PC, trên điện thoại, và trong «Mẫu nhanh» của Kiến thức, Beauty. Claude ra lệnh cũng dùng được.

**Máy đang dùng 0.9.9 trở về trước lên thẳng bản này thì có thêm** (các bản 0.10 đến 0.14 chưa phát hành riêng):

- **Màn hình ra lệnh ở trang chủ**: chọn thư mục source, mẫu, giọng, ghi yêu cầu rồi bấm Dựng.
- **Ra thẳng dự án CapCut (Windows)**: cảnh, chữ, giọng, nhạc, tiếng động, chuyển cảnh nằm từng lớp riêng, mở ra sửa được. Nhạc và hiệu ứng lấy từ kho CapCut trên máy.
- **Giọng đọc**: chọn Vbee hoặc giọng CapCut, app tự bấm tạo giọng trong CapCut.
- **Mẫu Kiến thức, Beauty**, và học mẫu mới từ dự án CapCut của bạn hoặc từ link video TikTok, YouTube.
- **Mục Kịch bản**: AI viết theo yêu cầu của bạn hoặc bạn tự viết, xem kế hoạch trước khi dựng.
- **Dựng nhiều video một lượt**: mỗi video một kịch bản, tít, nhạc và cảnh mở đầu riêng.
- **Ra lệnh từ điện thoại** bằng mã QR, cùng Wi-Fi hoặc 4G (qua Tailscale).

## [0.14.0] — 2026-12-26
**Dựng 5 video là ra 5 video khác hẳn nhau: mỗi video một kịch bản, bài đọc, tít, nhạc và cảnh mở đầu riêng, không chỉ khác hình.**

- **Mỗi video một kịch bản**: trước đây app viết một bài rồi dùng chung cho cả lượt. Giờ Claude viết đủ số bài, mỗi bài một góc kể (kể chuyện, dấu hiệu nhận biết, so sánh ưu nhược điểm, hiểu lầm hay gặp, hỏi đáp…). Câu mở đầu, lời đọc, tít và lời kết không trùng nhau. Bài nào vẫn na ná bài khác thì app cho viết lại.
- **Mỗi video một bài đọc**: lời của cả lượt được đưa sang CapCut một lần và bấm tạo một lần, không phải chờ từng video. CapCut bỏ sót câu nào thì app tạo lại đúng câu đó. Đọc 5 bài thì giọng có dấu ✦ (điểm CapCut) và giọng Vbee (phí) tốn nhiều hơn đọc một bài, app nhắc ngay dưới ô «Số video».
- **Cả lượt một giọng**: 5 video cùng một người đọc là giọng bạn chọn, kể cả câu phải tạo bù. Đổi sang giọng CapCut khác rồi dựng lại cùng kịch bản thì app tạo giọng mới; trước đây app lấy lại giọng cũ.
- **Nhạc không lặp**: app tìm hết các bài hợp không khí rồi mới dùng lại, và khi phải dùng lại thì lấy đoạn khác nếu bài đủ dài. Kho thiếu nhạc thì app nói rõ chỉ có mấy bài hợp.
- **Xem kế hoạch** có thẻ «Video 1, Video 2…» để đọc từng bài trước khi dựng, bấm «Sửa 5 kịch bản này» là sửa được cả lượt.
- **Tự viết nhiều bài một lần**: dán tất cả vào một ô, ngăn nhau bằng dòng «Video 1», «Video 2»… (tối đa 10 bài). Dán một bài mà chọn nhiều video thì video 1 đọc đúng bài của bạn, các video sau được viết khác đi. Muốn tất cả đọc chung một bài thì chọn **«Cùng đọc bài này»**.
- **Thời sự, Kiến thức, Beauty và mẫu của bạn** đều như vậy, ra lệnh từ PC, điện thoại hay Claude cũng vậy.
- Dự án CapCut đặt tên theo tít của từng video nên nhìn là biết video nào. Một video hỏng giọng thì các video khác vẫn dựng xong.

## [0.13.0] — 2026-12-26
**Clip ra đúng cái chất của mẫu: tít trong hộp, phụ đề đỏ viền trắng như «Mẫu nhanh», nhạc kịch tính cho chuyện nóng.**

- **Chữ như «Mẫu nhanh»**: mẫu Kiến thức và mẫu học từ link giờ có tít trong hộp trắng viền đen, nhãn nhỏ phía trên («CẢNH BÁO», «THỰC TRẠNG»…) và phụ đề đỏ viền trắng chạy theo lời. Thích kiểu khác thì chọn ở hàng **«Chữ»**: Hộp chữ, Chữ gọn, Như mẫu.
- **Trong CapCut chữ vẫn sửa được**, hộp là một ảnh nằm ngay dưới chữ. Sửa tít dài hơn hoặc ngắn hơn nhiều thì kéo lại cỡ hộp cho vừa.
- **Nhạc đúng không khí**: chuyện tai nạn, cảnh báo thì app chỉ lấy nhạc căng, không còn bốc nhầm nhạc vui hay chill. Có video mẫu thì theo không khí của mẫu. Muốn tự quyết thì chọn ở hàng **«Nhạc»** (Kịch tính, Tin tức, Vui vẻ…) hoặc ghi thẳng trong yêu cầu, ví dụ «nhạc kịch tính».
- **Kho nhạc CapCut đọc đủ hơn**: nhạc nền dài bạn từng lấy ở mục Hiệu ứng âm thanh (như «Cinema Trailer») giờ cũng được dùng. Kho chưa có bài hợp thì app nói rõ và chỉ cách thêm.
- **Nhạc không còn lúc quá nhỏ, lúc lấn giọng**: app đo độ to của giọng và của từng bài rồi cân cho nhạc nghe rõ mà vẫn nằm dưới giọng, áp dụng cả trong dự án CapCut.
- **Tiếng động hợp chuyện nóng**: tiếng đập trầm và lướt mạnh thay cho tiếng nảy, tiếng chuông vui tai.
- **Mở đầu cắt nhanh theo mẫu** khi video mẫu làm vậy, và mỗi cảnh đổi sang một clip khác. Tên bài nhạc và lý do chọn hiện ngay dưới kết quả.
- **Phụ đề trong CapCut nảy gọn từng cụm** thay cho hiệu ứng «Khắc laser», đọc kịp lời hơn. Với giọng CapCut, chữ sau dấu phẩy bật đúng lúc giọng nói tiếp, không còn chạy trước.
- **Phụ đề không còn cắt đôi từ**: «sự cố», «bắt đầu», «chia sẻ» luôn nằm trọn trong một lần hiện, áp dụng cho mọi mẫu.
- **Mỗi ý đổi clip theo từng cảnh** khi ý đó còn clip khác, không cắt hai lần liền trên cùng một clip.
- Thư mục source đã đổi tên, chuyển chỗ hoặc chưa cắm ổ đĩa thì app báo ngay lúc bấm Dựng, không còn dựng ra video toàn thẻ chữ.

## [0.12.0] — 2026-12-25
**Giọng CapCut tự động: app tự mở CapCut, chọn giọng và bấm tạo, bạn không phải bấm gì.**

- **Tự tạo giọng trong CapCut**. Ở mục Giọng đọc, chọn «2. Giọng CapCut» rồi chọn tên giọng (app gợi ý giọng bạn hay dùng). App mở dự án giọng, chọn giọng, bấm «Tạo lời nói», lấy giọng về dựng tiếp rồi trả CapCut về trang chủ. Mất khoảng 20–40 giây, lúc đó máy phải mở khoá màn hình và đừng động vào chuột.
- **Động vào chuột là app dừng tay**, chờ bạn xong rồi thử lại. CapCut đang mở dự án khác thì app chờ bạn về trang chủ, hoặc rời máy 1 phút.
- Nên bấm ★ Yêu thích giọng hay dùng trong CapCut để app nhận đúng. Giọng có dấu ✦ **tốn điểm CapCut** mỗi lần tạo, app ghi lại trong kết quả.
- Muốn tự chọn giọng như cũ: chọn «Tôi tự bấm». App không bấm được thì cũng quay về cách này và nói lý do.
- **Lời đọc liền mạch hơn**: quãng nghỉ ở dấu phẩy, giữa các câu và giữa mở đầu với nội dung đều ngắn lại. Các câu trong dự án giọng CapCut nằm sát nhau, không còn khoảng trống dài.

## [0.11.1] — 2026-12-25
**Sửa lỗi «EINVAL… rename» làm hỏng video ngay sau khi AI viết xong kịch bản trên Windows.**

- **Hết lỗi khi AI viết kịch bản và khi bấm «Xem kế hoạch»**. Kịch bản viết xong được nhớ lại, nên bấm Dựng sau khi xem kế hoạch không phải viết lại lần nữa.
- **Cảnh mở đầu và lời kết đúng chuyện**: trước đây app lấy cảnh bất kỳ trong thư mục, giờ chỉ lấy cảnh hợp với câu đang đọc. Thiếu cảnh thì bù bằng clip gần nội dung nhất.
- **Tít tối màu học từ video mẫu** tự có viền trắng để đọc được trên cảnh quay.
- Lời AI viết bám sát độ dài bạn chọn hơn. Chủ đề tai nạn, cảnh báo không còn bị ghép nhạc vui khi AI không chọn được nhạc.

## [0.11.0] — 2026-12-25
**Học mẫu từ link video, mục Kịch bản riêng, xem kế hoạch trước khi dựng, ảnh AI minh hoạ.**

- **Học mẫu từ link video**: bấm «Học mẫu mới…», dán link TikTok hoặc YouTube (tối đa 3 phút). App học nhịp cắt, chuyển cảnh, kiểu chữ, độ to nhạc và cách kể, rồi dùng cho video của bạn. Không lấy hình, nhạc hay lời của video đó. Video Facebook, Instagram thì tải về máy rồi chọn file. Lần đầu app hỏi trước khi cài công cụ tải video (khoảng 23 MB). Cần kết nối Claude để học đủ; chưa có thì chỉ học được nhịp cắt và độ to nhạc.
- **Mục Kịch bản**: chọn «AI viết» thì ghi chủ đề và muốn kịch bản như nào; chọn «Tự viết» thì dán bài của bạn hoặc lấy từ file, giọng đọc đúng từng chữ. Trên điện thoại cũng có mục này.
- **Xem kế hoạch**: app cho xem nó hiểu gì trong từng clip, lời đọc ra sao và mỗi ý dùng cảnh nào, trước khi dựng. Chưa ưng thì bấm «Sửa kịch bản này». Dựng xong vẫn xem lại được.
- **Ảnh AI minh hoạ** cho Kiến thức, Beauty và mẫu của tôi: vẽ cho chỗ source thiếu cảnh, hoặc mỗi ý một ảnh. Mặc định tắt. Tối đa 6 ảnh mỗi lần bấm Dựng, tính tiền vào tài khoản vẽ ảnh của bạn.

## [0.10.2] — 2026-12-25
**Ra lệnh từ điện thoại ở mọi nơi, kể cả khi dùng 4G.**

- **Dùng ở ngoài qua Tailscale**: cài Tailscale trên PC và điện thoại, đăng nhập cùng tài khoản. App tự nhận ra và hiện một mã QR cố định dùng được cả Wi-Fi lẫn 4G. Trang ra lệnh không mở công khai ra internet.
- Không cài Tailscale thì vẫn dùng như cũ khi điện thoại cùng mạng với PC.

## [0.10.1] — 2026-12-25
**Điện thoại: chọn được source nằm sâu trong nhiều thư mục, mã QR cố định.**

- **Chọn source trên điện thoại**: bấm mở dần từng thư mục, bộ mới sửa nằm trên cùng, thấy số video và ảnh bên trong. Source đã dựng trên PC gần đây tự có sẵn.
- **Mã QR cố định** theo tên máy: địa chỉ mạng của PC đổi thì mã vẫn dùng được, chỉ đổi khi bạn bấm «Đổi mã». Thêm nút «Lưu ảnh mã» để in ra hoặc cất trong điện thoại.

## [0.10.0] — 2026-12-25
**App là nơi ra lệnh, CapCut là nơi dựng: chọn source, mẫu, giọng, ghi yêu cầu rồi nhận dự án CapCut mở ra sửa được. Ra lệnh được cả từ điện thoại.**

- **Màn hình ra lệnh ở trang chủ**: chọn thư mục source, mẫu, giọng, ghi yêu cầu và bấm Dựng. App đọc được độ dài và số video ngay trong câu yêu cầu.
- **Dự án CapCut (Windows)**: video dựng xong nằm sẵn trong CapCut với cảnh, chữ, giọng, nhạc, tiếng động và chuyển cảnh ở từng lớp riêng. Nhạc, hiệu ứng và phông chữ lấy từ kho CapCut đã có trên máy.
- **Mẫu mới «Kiến thức» và «Beauty»**, bên cạnh «Thời sự».
- **Mẫu của tôi**: app học nhịp cắt, kiểu chữ, chuyển cảnh và nhạc từ dự án CapCut bạn đã làm, rồi dùng cho video sau.
- **Giọng đọc**: chọn 1 là Vbee hoặc 2 là giọng CapCut. App không chọn sẵn giọng nào. Giọng CapCut cần bạn chọn giọng trong CapCut, app chờ rồi dựng tiếp.
- **Ra lệnh từ điện thoại**: bấm «Điện thoại» ở trang chủ, bật lên rồi quét mã QR. Điện thoại phải cùng mạng với PC, PC đang thức và mở NSV Edit. Mặc định tắt.

## [0.9.9] — 2026-12-18
**Windows + card NVIDIA: xuất video nhanh hơn, không còn bị đẩy sang mã hoá phần mềm khi GPU giải mã lỗi.**

- **Giải mã footage bằng NVIDIA (NVDEC)**:
  - Máy Windows có card NVIDIA giờ giải mã video HEVC (DJI, iPhone, Sony…) bằng NVDEC của card, thay cho D3D11VA.
  - Trước đây D3D11VA hay báo lỗi «Unable to lock D3D11VA surface» khi app dựng nhiều khúc song song, nên lần nào cũng phải xuất lại bằng phần mềm.
  - Thử trên card GTX 1660 Ti, video dọc 1080×1920 dài 30 giây, chất lượng chuẩn: xuất xong trong khoảng 17 giây, trước đây khoảng 22 giây.
- **GPU lỗi thì chỉ hạ phần bị lỗi**:
  - Trước đây hễ GPU lỗi là app bỏ luôn cả bộ mã hoá GPU (NVENC) và xuất bằng phần mềm.
  - Giờ app hạ từng bậc: giải mã lỗi thì giải mã bằng CPU nhưng vẫn mã hoá bằng GPU. Chỉ khi mã hoá GPU cũng lỗi mới chuyển sang phần mềm.
  - Dòng thông báo lúc xuất ghi rõ app đang dùng cách nào.
- Máy Mac và máy Windows dùng card Intel / AMD: không thay đổi.

## [0.9.8] — 2026-12-11
**Windows: video xuất ra có đủ giọng hook AI đọc, tiếng khớp hình; xuất không còn dừng vì lỗi NVENC. Chọn tên video và thư mục lưu ngay lúc bắt đầu.**

- **Mất giọng hook khi xuất (Windows)**:
  - Video xuất ra trên Windows thiếu đoạn giọng AI đọc hook. Phần tiếng còn lại bắt đầu sớm hơn hình đúng bằng độ dài hook, nên lời lệch khỏi phụ đề. Nguyên nhân: FFmpeg bản Windows xử lý khác cách app đặt từng đoạn tiếng vào đúng giây.
  - Giờ app chèn khoảng lặng thật trước mỗi đoạn tiếng, cho kết quả giống nhau trên mọi máy: giọng hook ở đầu, lời trong clip đúng giây, tiếng dài bằng video.
- **Lỗi «h264_nvenc … CreateInputBuffer failed / Unable to lock D3D11VA surface» làm hỏng lần xuất**: card đồ hoạ lỗi ở vài khúc đang dựng song song. Trước đây chỉ khúc lỗi đầu tiên được làm lại bằng mã hoá phần mềm, các khúc sau báo lỗi luôn. Giờ mọi khúc lỗi đều tự làm lại bằng phần mềm (chậm hơn nhưng chắc chắn ra video).
- **Tên video + Lưu vào ngay từ đầu**:
  - **Tạo dự án mới** (trang chủ): gõ tên video và chọn thư mục trước khi bấm Ngang / Dọc. Bấm Xuất là ra đúng «thư mục / tên.mp4». Lưu dự án cũng gợi ý cùng chỗ đó.
  - **Dựng video AI** (Từ thư mục dự án / Kịch bản + media / Montage): ô «Tên video + Lưu vào» nằm ngay đầu hộp. Dự án AI dựng xong xuất thẳng vào thư mục đó.
  - **Mẫu nhanh**: ô tên và thư mục xuất chuyển lên đầu hộp (trước ở bước 6), kèm dòng báo trước file sẽ nằm ở đâu.
  - App nhớ thư mục chọn lần trước.

## [0.9.7] — 2026-12-11
**Mac: tự cập nhật cả khi app được mở thẳng từ file cài .dmg.**

- Trước đây mở NSV Edit ngay trong cửa sổ .dmg (hoặc từ Downloads) thì macOS chạy app từ một chỗ tạm chỉ đọc. App không tự cập nhật được, chỉ hiện nút «Tải bản mới» kèm lời nhắc kéo vào Applications, dù app đã nằm sẵn trong Applications.
- Giờ app tự tìm ra mình đang chạy từ đâu, tải bản mới rồi cài thẳng vào Applications (thay bản cũ ở đó nếu có). Khởi động lại là mở bản trong Applications.

## [0.9.6] — 2026-12-11
**Mẫu nhanh: dựng nhiều video một lượt thì mỗi video tự khác cảnh, thứ tự source, đoạn lời, cảnh mở đầu và nhạc; tít dài quá khung thì AI tự rút gọn; phụ đề luôn mở ra ở kiểu chữ đỏ viền trắng; bỏ chữ do AI viết trong thân video (hay che mặt người nói).**

- **Các video trong một lượt «Mỗi video một hook» không còn giống nhau** (tự động, không cần bật gì):
  - App nhớ những gì các video trước trong lượt đã chọn: cảnh, cảnh mở đầu, đoạn lời trong clip, bài nhạc. Video sau tự né.
  - **Thứ tự source khác nhau**: video 1 theo trình tự quay, video 2 đưa khoảnh khắc mạnh nhất lên đầu, video 3 bắt đầu từ giữa, video 4 đi ngược.
  - **Đoạn lời trong clip khác nhau** (thân «Giọng của mẫu»): Claude được báo các đoạn video khác đã dùng để chọn đoạn khác. Clip quá ít lời thì mới dùng lại, khi đó không mở đầu bằng đoạn cũ và có báo «Clip ít lời».
  - **Cảnh mở đầu khác nhau**: Claude chọn cảnh mở đầu né cảnh các video trước đã mở đầu.
  - **Nhạc khác nhau**: bài các video trước đã dùng bị loại, lấy bài hợp nhất còn lại.
  - Dựng lại một video trong lượt cũng né các video còn lại. Dựng qua Claude Desktop / Claude Code cũng vậy (nhiều job chung `batch`).
- **Tít / hook dài hoặc to quá → gọn lại**:
  - Tít trong box tin tức / khung «Hóng biến» không vừa ở cỡ chữ dễ đọc → Claude rút gọn (giữ ý chính, mọi con số, giá, tên riêng; không thêm gì). Không có Claude → app tự cắt ở chỗ ngắt câu. Giọng đọc vẫn đọc đủ lời hook. Có ghi trong cảnh báo của job, và hộp Mẫu nhanh báo trước khi hook / tít quá dài.
  - Claude tự viết tít ngắn hơn: 6–12 chữ (trước 8–22).
  - Khung tít «Hóng biến» tối đa 4 dòng (tự thu cỡ), không còn hộp to che nửa khung.
  - Tít chạy chữ ở hook: tối đa 2 dòng ở cỡ to nhất vừa; dài thì 3 dòng cỡ nhỏ hơn.

- **Phụ đề đỏ viền trắng là mặc định cố định**: mỗi lần mở hộp Mẫu nhanh, «Kiểu phụ đề» luôn về «Đỏ viền trắng». Chọn «Nhỏ gọn trắng» / «To từng cụm» chỉ áp cho lượt dựng đó, lần sau lại về đỏ.
- **Bỏ chữ AI trong thân video**:
  - Thân «Giọng của mẫu»: bỏ «Chữ tóm ý từng đoạn» (Claude viết, VD «GIÁ RẺ NHẤT CHỈ 9.000 ĐỒNG») — thân chỉ còn phụ đề lời nói.
  - «Chữ trên màn hình» / «Chữ thêm trong thân» chỉ còn Tắt / **Tự ghi** — bỏ «AI viết».
  - Job / nháp cũ đang bật hai phần này vẫn mở được, dựng lại thì không có chữ AI.
- **Phụ đề không cắt đôi con số**: «chỉ 9.000 đồng» không còn hiện «CHỈ 9.» rồi «000 ĐỒNG». «1.5 lít», «TP.HCM» cũng vậy.
- MCP: bỏ `body.captions` và `texts.ai` khỏi hướng dẫn cho Claude Desktop / Claude Code; hướng dẫn dùng `batch` khi mỗi video một hook.

## [0.9.5] — 2026-12-10
**Mẫu nhanh: tít «Giống lời hook» (giọng đọc gì, tít ghi y chang — mỗi video theo hook của nó) và mục «Lưu ý chữ & giọng đọc» trước khi bấm dựng (9 ngàn đồng → 9k, giá từ 1 triệu → 1xxx, 9k đọc «9 nghìn»).**

- **Tít «Giống lời hook»** (bước 2 → Tít: AI tự viết / **Giống lời hook** / Tự ghi):
  - Dựng hàng loạt «Mỗi video một hook»: tít của mỗi video = đúng lời hook của video đó, không cần gõ lại.
  - Đè cả tít trong file kịch bản; hook dài thì chữ trong box tự nhỏ lại cho vừa 4 dòng (có báo trước).
- **Lưu ý chữ & giọng đọc** (bước 4, dưới Ghi chú khi dựng — áp cho mọi video trong lượt):
  - **Chữ trên màn hình** — mỗi dòng «lời đọc → chữ ghi», VD «9 ngàn đồng → 9k»: áp cho phụ đề, tít, chữ thân, CTA, thumbnail.
  - **Giọng đọc** — mỗi dòng «chữ → cách đọc», VD «MAGIC → ma-gic»: chỉ đổi lời gửi giọng AI, chữ trên màn hình vẫn như đã gõ.
  - 3 nút nhanh: **Giá viết gọn** (9 ngàn đồng → 9k, 1 triệu 2 → 1tr2), **Che giá từ 1 triệu** (→ 1xxx), **Giọng đọc rõ giá viết tắt** (9k → 9 nghìn, bật sẵn).
  - Phụ đề vẫn hiện theo nhịp giọng: giọng đọc «10 nghìn» thì phụ đề hiện «10K» đúng lúc đó. «1 triệu người xem», «100 tiếng», «50%» không bị đổi nhầm.
  - Tiếng «tiền» (SFX) vẫn nhận ra giá đã viết gọn / đã che (1tr2, 9k5, 1xxx).
- MCP: `hook.card.fromHook` và `wording` cho Claude Desktop / Claude Code ra lệnh.

## [0.9.4] — 2026-12-10
**Mẫu nhanh: lời thân riêng cho từng video (gõ, nhập file kịch bản hoặc file giọng thu sẵn), màu không còn cháy sáng (giữ màu gốc / tự cân an toàn, video HDR iPhone đúng màu), phụ đề nói tới đâu hiện tới đó, SFX hiểu nội dung (nhắc giá → tiếng tiền).**

- **Lời thân riêng cho từng video** (phần Thân → «Nhạc + giọng AI đọc tiếp»):
  - Dựng N video thì có N ô lời thân. Mỗi ô: gõ lời, **Nhập file…** kịch bản (Word / Excel / txt / md) hoặc **file giọng thu sẵn** (mp3 / wav / m4a…) thay giọng AI.
  - **Nhập 1 file cho cả N video** (mỗi video một khối «Video 1 — Nội dung: …») hoặc **Dán** cả danh sách.
  - Chọn được «Một lời thân cho cả N video». Một hook chung vẫn dùng được với lời thân riêng.
  - Giọng thu sẵn: app nghe lại bằng whisper để phụ đề khớp từng chữ. Chưa cài whisper thì rải chữ bạn gõ theo độ dài file và báo có thể lệch.
- **Màu không còn cháy sáng**:
  - Lựa chọn mới ở bước 1: **Giữ màu gốc** (không lọc màu, không tự cân) hoặc **Tự cân (an toàn)**.
  - Tự cân không đẩy sáng làm cháy vùng sáng (đèn, lửa, trời): đo vùng sáng nhất, khung đã có chỗ cháy thì không đẩy sáng, cảnh tối chỉ sáng lên nhẹ. Cân trắng theo vùng gần xám (tường, mặt bàn) nên băng rôn đỏ, lá cây không còn kéo lệch màu. Tông màu theo mood nhẹ hơn.
  - **Video HDR của điện thoại** (iPhone «Video HDR», HLG / PQ) được chuyển về màu thường đúng cách ở mọi chỗ: xuất video, bản xem trước, ảnh thu nhỏ, đo màu. Hết bạc màu / chói.
- **Phụ đề nói tới đâu hiện tới đó**: mỗi lần một dòng ngắn (chữ đỏ 2–4 chữ, chữ nhỏ tối đa 6 chữ), chữ hiện đúng lúc giọng đọc tới. Không hiện cả cụm dài, không xuống dòng. Tắt được bằng ô «Nói tới đâu hiện tới đó».
- **SFX hiểu nội dung**:
  - App đọc lời đọc / lời nói và chữ trên màn hình, đặt tiếng đúng chữ: nhắc giá, số tiền, mua, chốt đơn → **ka-ching** · giảm giá, sale, % → đồng xu · quà, miễn phí → lấp lánh · nổ → boom · sốc, chấn động → hit · cảnh báo → còi nhẹ · lừa đảo, hàng giả → buzzer · chính hãng, an toàn → ding · chỉ còn, sắp hết → tích tắc…
  - Ghi chú khi dựng kiểu «khi nhắc đến giá có sfx tiền» được làm đúng, kể cả khi ghi chú «ít hiệu ứng».
  - Có Claude: Claude đọc lời và chọn thêm chỗ hợp tiếng (chỉ chọn chữ có thật trong lời).
  - Tiếng giãn cách hợp lý, không dày đặc; tiếng điểm cắt tự né chỗ đã có tiếng theo nội dung.
- **Mắt Thần + bộ não nhanh hơn, thông minh hơn**:
  - Đọc source nhanh hơn nhiều: clip dài chỉ giải mã khung chính, video HEVC từ ~1080p trở lên dùng giải mã phần cứng. Thư mục 28 clip 4K (~27 phút) từ khoảng 4–6 phút còn khoảng 25–45 giây; lần sau gần như tức thì.
  - Claude xem clip theo từng nhóm ngay khi có ảnh, chạy song song; Mắt Thần xem tất cả clip một lần. Claude đọc ghi chú chạy cùng lúc với chọn nhạc.
  - Sửa lỗi video iPhone 10-bit bị đo độ sáng sai (cảnh nào cũng bị coi là cháy sáng khi chọn cảnh).
  - Hiện rõ đang làm gì: «Đo hình 5/26 · Claude đã xem 6/26 · Mắt Thần xong».
- **Lọc source** (bước 1 Mẫu nhanh): app xem từng clip và gợi ý bỏ kèm lý do — quá ngắn, tối quá, cháy sáng, mờ nhoè, hỏng / quay nhầm, video đã dựng sẵn (phụ đề cháy, nhiều điểm cắt), quay màn hình, cảnh quay trùng (giữ bản tốt hơn), lạc đề so với hook. Bật / tắt từng clip; video tải từ TikTok được nhắc về bản quyền. Không bấm lọc thì app tự bỏ clip hỏng rõ khi dựng. Cảnh mở đầu bạn chọn không bao giờ bị lọc. Clip bị bỏ được liệt kê trong lưu ý của video.
- **Cảnh AI chỉ tạo khi ghi chú yêu cầu**: tạo cảnh bằng Seedance / ảnh AI (tốn phí) chỉ khi ghi chú khi dựng nói rõ chèn / tạo cảnh (VD «khúc giữa thiếu cảnh xe cứu hoả, tìm và chèn»). Lời đọc nhắc tới thứ source không có thì app dùng clip có sẵn gần nghĩa nhất, không tự tạo cảnh. Ô ghi chú báo ngay ghi chú hiện tại có tạo cảnh AI hay không.
- **Học trong lúc dùng**: khi bạn lưu / xuất dự án Mẫu nhanh đã sửa, app so với bản AI dựng — clip bạn bỏ / thay bị chấm thấp, clip bạn chèn / giữ làm mở đầu được chấm cao — và nhớ theo thư mục source. Lần dựng sau chọn cảnh và Claude chọn mở đầu theo điểm đã học.

## [0.9.3] — 2026-12-10
**Sửa hàng loạt chữ từ cỡ chữ tới hiệu ứng, thay thế clip kiểu CapCut, xem trước video trong bảng Media, kéo đầu phát ở bất cứ đâu, nhạc nền tự lưu vào app, SFX sinh động hơn.**

- **Sửa hàng loạt chữ / phụ đề**:
  - **Kiểu nhanh**: Đỏ viền trắng · Trắng viền đen · Karaoke vàng · Hóng biến · Vàng nổi · Box đen · Box đỏ. Bấm một lần là đổi cả nhóm: phông, độ đậm, màu, viền, box, karaoke, hiệu ứng.
  - Ô mới: **phông**, **độ đậm**, **karaoke** (từ đang nói đổi màu, chọn màu), **đổ bóng**, **hiệu ứng vào / ra** (mờ dần, trượt lên, trượt xuống, bật nảy, đánh máy) kèm thời lượng, **hiện dần** từng từ / từng dòng.
  - Hiệu ứng tự ngắn lại nếu dài quá nửa dòng chữ (phụ đề từng cụm chỉ dài khoảng nửa giây).
  - Nút **Xem thử** phát từ dòng đầu của nhóm để xem ngay trên trình phát.
- **Thay thế clip kiểu CapCut**:
  - Kéo media từ bảng Media hoặc từ Finder **thả đè lên clip** trên timeline: clip sáng lên «Thả để thay thế» (giữ ⌥ khi thả để chèn như cũ).
  - Hộp **Thay thế**: xem trước file mới, dải khung hình, khung chọn dài đúng bằng clip (kéo để chọn đoạn dùng), «Phát đoạn chọn».
  - Ô **«Giữ hiệu ứng của clip gốc»** giữ vị trí / zoom, màu, chuyển cảnh, keyframe, chuyển động, âm lượng. Bỏ chọn thì clip mới sạch.
  - Vị trí và độ dài clip trên timeline không đổi. File mới ngắn hơn clip thì app báo trước.
  - Chuột phải → «Thay thế clip…» và nút «Thay media…» trong bảng bên phải cũng mở hộp này.
- **Xem trước video trong bảng Media**:
  - Rê chuột ngang trên thẻ video để tua xem trước (dùng bản proxy nếu có).
  - Nút **xem** trên thẻ: xem có tiếng, tua bằng dải khung hình, «Chèn tại đầu phát» hoặc «Thay clip đang chọn».
- **Kéo đầu phát ở bất cứ đâu** (như CapCut): bấm vùng trống của mọi hàng hoặc vùng dưới các hàng để đầu phát nhảy tới đó, kéo tiếp để tua; nắm đường đầu phát ở bất cứ đâu theo chiều dọc để kéo. Kéo sát mép thì timeline tự cuộn.
- **Nhạc nền tự lưu vào app**:
  - Nhạc nền bạn nhập vào dự án (từ Finder, bảng Media, thư viện nhạc) được chép vào **Kho nhạc của app** (thư mục «Nhạc đã nhập»). Dự án khác và Mẫu nhanh dùng lại được.
  - Tab Âm thanh có mục **Kho nhạc của app**: nghe thử, thêm vào timeline tại đầu phát, bỏ khỏi kho (vào Thùng rác), mở thư mục kho, tìm bài.
  - Tắt được bằng ô «Tự lưu nhạc nền đã nhập vào kho». Bài trùng không chép lại.
- **SFX sinh động hơn**:
  - Tab SFX có nút **«Rải SFX cho sinh động»** với 3 mức Nhẹ / Vừa / Sôi động: tiếng chuyển cảnh hợp kiểu chuyển cảnh (zoom → zoom vèo, glitch → glitch, trượt → vuốt…) và xoay vòng nhiều tiếng, pop khi chữ / sticker hiện. Mức Sôi động thêm riser dâng lên và tiếng nện ở cao trào. Chỗ đã có SFX thì bỏ qua.
  - Mẫu nhanh dùng nhiều tiếng hơn: tiếng vút ở điểm cắt (whoosh, vuốt, whoosh kép, zoom vèo xoay vòng theo từng video), tiếng khi chữ hiện thay đổi (swoosh, pop, bong bóng), pop khi chữ tóm ý bật ra, riser nhỏ dẫn từ hook vào thân. Ghi chú «ít hiệu ứng» vẫn giữ tối giản.

## [0.9.2] — 2026-12-10
**Sửa lỗi bản Mac chip Apple báo «Không tìm thấy FFmpeg».**

- Bản Mac chip Apple (arm64) đóng gói ffprobe thiếu quyền chạy, nên app báo «Không tìm thấy FFmpeg» dù đã có sẵn FFmpeg.
  - App tự sửa quyền chạy của FFmpeg / ffprobe đi kèm khi khởi động.
  - Bước build đặt đúng quyền, và bước kiểm tra trước khi phát hành chặn mọi file chạy thiếu quyền.

## [0.9.1] — 2026-12-10
**Dựng hàng loạt mỗi video một hook (gõ, dán hoặc nhập file kịch bản), timeline kiểu CapCut (tự động gắn, liên kết, sửa chữ ngay trên timeline), phụ đề đỏ viền trắng, box tin tức đúng chỗ đã chốt, sửa hàng loạt, khung an toàn kiểu CapCut, xuất video bền hơn.**

- **Mẫu nhanh — mỗi video một hook**:
  - Chọn thư mục và số video (1–20), rồi chọn «Một hook cho cả N video» hoặc «Mỗi video một hook».
  - Mỗi video một ô hook để gõ thẳng. Hoặc bấm «Dán danh sách», hoặc «Nhập từ file kịch bản» (Word, Excel, txt, md, csv).
  - File nhận nhiều dạng: khối «Video 1 — Hook: … — Nội dung: …», mỗi dòng một hook, hoặc bảng có cột «Hook» (+ «Tít», «Nội dung»).
  - Lời thân (giọng AI) có 2 lựa chọn: **AI viết** theo hook và hình trong thư mục, hoặc **Tự ghi / lấy từ file**.
  - N video vào chung một thư mục xuất. Mỗi video đổi nhạc, cảnh mở đầu và nhịp cắt để không giống nhau.
- **Edit theo mẫu — dựng nhiều video một lần**:
  - Mục «Yêu cầu» có thêm «Số video» (1, 2, 3, 5) và bảng kịch bản giống Mẫu nhanh.
  - Mỗi video có hook và nội dung riêng (gõ, dán hoặc nhập file). Để trống thì AI viết, mỗi video một góc khác.
  - App dựng lần lượt, mỗi video một dự án. Video đầu mở trên timeline, các video còn lại ở Trang chủ → Gần đây.
- **Timeline kiểu CapCut**:
  - Nhóm nút **Nam châm** · **Tự động gắn (phím N)** · **Liên kết** trên thanh timeline. App nhớ lựa chọn của bạn.
  - **Liên kết**: kéo, cắt hay xoá clip video chính thì chữ, lớp phủ, SFX nằm trên clip đó đi theo. Phụ đề và hiệu ứng trải cả video không bị kéo theo.
  - **Hàng chữ cao hơn**, chữ đọc rõ trong ô. Đầu hàng có biểu tượng loại track. Tay cắt hai đầu clip to hơn, hiện vạch nắm khi rê chuột.
  - **Nhấp đúp clip chữ để sửa ngay trên timeline**: Enter lưu, Shift+Enter xuống dòng, Esc huỷ.
  - **Kéo nhiều clip cùng lúc**: chọn nhiều clip (⇧ bấm) rồi kéo, cả nhóm dời cùng khoảng.
  - **Kéo clip lên vùng trống trên cùng → tạo hàng mới**. Menu chuột phải có «Tách ra hàng riêng», «Sửa chữ», «Sửa hàng loạt chữ / box».
  - Kéo sát mép timeline thì tự cuộn.

- **Phụ đề Mẫu nhanh mặc định giống clip mẫu**:
  - Chữ đỏ in hoa siêu đậm, viền trắng dày, không nền.
  - Hiện từng cụm 2–4 chữ, đáy nằm sát mép an toàn của TikTok / Reels / Shorts.
  - Brand kit không đổi font của kiểu này. Vẫn chọn được «Nhỏ gọn trắng» hoặc «To từng cụm».
- **Box tin tức «CHẤN ĐỘNG» mặc định ở vị trí «Dưới»**, đúng chỗ bạn đã kéo tay: tâm hộp tít ở 75% chiều cao, nhãn ở 61%.
  - Box hiện suốt video thì phụ đề tự nhích lên trên box, không đè lên nhau.
- **Nút «Sửa hàng loạt»** (thay cho «Sửa chữ») trên thanh trên:
  - Lọc theo Phụ đề / Chữ AI & tít / Box tin tức.
  - Kiểu chung cho cả nhóm: bật / tắt box nền, màu box, màu chữ, in hoa, màu và độ dày viền, cỡ chữ, vị trí dọc. ⌘Z để hoàn tác.
  - Vẫn tìm & thay chính tả, sửa từng dòng. Phụ đề 2 dòng sửa trong ô nhiều dòng.
- **Chữ AI chỉ còn box và chữ**: bỏ đường khoanh đỏ quanh chữ của khung an toàn và bóng mờ quanh chữ trong box.
- **Khung an toàn kiểu CapCut**:
  - Trình phát phủ giao diện mô phỏng của TikTok, YouTube Shorts, Instagram Reels, Facebook Reels, YouTube / Facebook ngang.
  - Có nút thích, bình luận, lưu, chia sẻ, avatar, tên kênh, mô tả, thanh trên và thanh điều hướng. Icon vẽ dạng chung, không dùng logo của nền tảng.
  - Góc trên báo số chữ đang bị che.
- **Xuất video bền hơn**:
  - Mẫu nhanh xuất lỗi (ví dụ «FFmpeg lỗi (mã 222)») thì tự xuất lại một lần bằng mã hoá phần mềm và ghi chú trong cảnh báo.
  - Lỗi ffmpeg không ghi lý do giờ có câu giải thích (mã 222 = bộ mã hoá phần cứng từ chối, ổ đầy, hết bộ nhớ…).
  - Lệnh ffmpeg lỗi được ghi đủ vào nhật ký `nsv-edit.log` để lần ra nguyên nhân.
- **Ghi chú cần chèn cảnh mà chưa bật nguồn AI**: app nói rõ cần cảnh gì và nhắc dán khoá Seedance / OpenAI ở Cài đặt → Nguồn media. Trước đây app bỏ qua không báo.
- **Mượt hơn**:
  - Trang chủ báo khi máy Apple Silicon đang chạy bản cho máy Intel (qua Rosetta, chậm khoảng 2 lần) và chỉ cách cài bản arm64.
  - Lần cập nhật tự động tới cũng tự chuyển sang bản arm64.
  - ⌘ + lăn chuột trên timeline phóng to / thu nhỏ đúng, không còn lỗi lặp lại trong nhật ký.

## [0.9.0] — 2026-12-10
**Trang chủ gọn, Edit theo mẫu chép y chang chỉ đổi chủ đề, Mẫu nhanh có box tin tức + ghi chú, cảnh AI bằng Seedance, thumbnail AI khi xuất.**

- **Trang chủ còn 2 lối vào**:
  - **Tạo dự án mới**: chọn Ngang 16:9 hoặc Dọc 9:16.
  - **Dựng video AI**: một hộp có 4 tab — Mẫu nhanh, Edit theo mẫu, Từ thư mục dự án, Viết kịch bản & voice.
  - Mục Gần đây gọn hơn: tên dự án, thư mục, thời gian sửa.
- **Edit theo mẫu — giống y chang clip mẫu, chỉ khác chủ đề**:
  - Học đủ chi tiết ô chữ:
    - Nền box, viền box, bóng đổ lệch, khoảng đệm, nhãn nhỏ trên box (kiểu «CHẤN ĐỘNG»).
    - Vị trí trên khung, số dòng, số chữ mỗi dòng.
    - Box giữ suốt video hay chỉ hiện từng đoạn.
  - Học xong có bước **Yêu cầu**: nhập chủ đề (giá vàng, chiến sự, làm bánh, daily…), chi tiết thêm, thư mục footage, độ dài, tỉ lệ, giọng đọc. Bấm «Dựng theo mẫu».
  - Claude viết nội dung đúng khuôn mẫu theo chủ đề, đủ số dòng / số chữ cho từng ô chữ.
    - **Không bịa số liệu**: thiếu số liệu thì để «[…]» và báo bạn điền.
    - Chọn cảnh trong thư mục đúng chủ đề, bỏ cảnh lạc đề.
  - Thiếu cảnh → **tạo bằng AI** (Seedance, rồi ảnh OpenAI), có giới hạn số cảnh mỗi lần dựng.
    - Lượt tạo AI dành trước cho đoạn không có cảnh nào khớp trong thư mục.
    - Hết lượt thì dùng cảnh có sẵn gần nhất, không mượn cảnh AI của bước khác.
    - Báo cáo dựng ghi đủ chi phí: Claude viết nội dung, Claude đạo diễn / xem hình, số cảnh AI đã tạo và credit Seevio.
  - Tỉ lệ dựng theo clip mẫu: mẫu dọc → video dọc 9:16.
  - Chữ đặt đúng kiểu + vị trí như mẫu và luôn nằm trong khung an toàn. Phụ đề không xuống vùng nút của TikTok.
    - Mẫu có nhiều ô chữ (tít mở đầu, ô giá, ô cuối…): chữ mở đầu vào ô mở đầu, chữ từng đoạn vào ô hợp số chữ, câu kết vào ô cuối.
    - Chữ dài hơn ô của mẫu tự thu cỡ. Chữ không đè lên phụ đề đang chạy.
  - Mẫu có nhạc mà chưa tải bài giống mẫu → dùng bài giống nhất trong kho nhạc của bạn và nhắc tải.
  - Học mẫu ổn định hơn: Claude xem mẫu làm 2 lượt (phong cách / bố cục chữ), không còn lỗi khi mẫu nhiều chi tiết.
  - Nhạc: có thêm «Nhạc gốc của clip mẫu (y chang)», kèm cảnh báo bản quyền khi clip không phải của bạn. Đoạn bùng nổ của nhạc rơi đúng giây như mẫu.
  - SFX «theo nhịp nhạc» đặt đúng phách.
  - Chọn lại mẫu đã học ngay ở bước đầu, không phải học lại.
- **Mẫu nhanh**:
  - **Cảnh mở đầu**: AI chọn hoặc bạn chọn clip (+ giây bắt đầu).
  - **Box tin tức cố định** (công tắc, nhớ giữa các lần dùng):
    - Nhãn đỏ nền trắng, hộp trắng viền đen dày, bóng đỏ lệch, chữ đỏ in hoa viền trắng.
    - Vị trí Giữa / Trên / Dưới. Hiện suốt video hoặc chỉ ở hook.
    - Tít dài tự thu cỡ theo số đo chữ thật, tối đa 4 dòng. Nhãn nằm trên mép hộp, không che chữ.
  - **Tít hook và chữ thân**: AI tự viết hoặc bạn tự ghi.
  - **Phụ đề nhỏ** gần đáy, luôn trên mép an toàn của TikTok / Shorts / Reels / Facebook.
  - Thân «giọng của mẫu»: bỏ câu nói vấp, câu nói với ekip / lỡ lời, và chỉ giữ một lần nói khi clip quay nhiều lần cùng một câu.
  - Phụ đề lời mẫu tự sửa chữ máy nghe sai (VD «siêu xeo» → «siêu sale», «săn đi hơi» → «săn deal hời»). App chỉ nhận bản sửa khi giữ nguyên ý và mọi con số.
  - Thông báo xong job ghi đủ chi phí: Claude, ảnh thumbnail OpenAI, cảnh AI tạo theo ghi chú.
  - **Ghi chú khi dựng**: AI đọc và làm theo. Ví dụ: «nhịp nhanh, bắt mắt», «khúc giữa thiếu cảnh …, tìm và chèn» (cảnh thiếu được tạo bằng AI).
- **Nguồn cảnh AI**:
  - **Seedance qua BytePlus ModelArk hoặc Seevio (seevio.ai)**: dán khoá trong Cài đặt → Nguồn media. App tự nhận theo dạng khoá (`sk_live_…` = Seevio) hoặc bạn chọn rõ «Đi qua». App tạo, chờ, tải video về ngay; dùng lại khi dựng lại cùng mô tả; báo lỗi tiếng Việt rõ ràng (khoá sai, hết credit, nội dung bị từ chối…). Seevio tính theo credit — báo cáo dựng ghi số credit, nhập đơn giá USD / credit để quy ra tiền. «Kiểm tra tất cả» có thêm dòng Seedance (không tốn phí).
  - Khoá dán vào được làm sạch: bỏ khoảng trắng, ký tự ẩn, chữ `Bearer ` / `Authorization:` và dấu ngoặc thừa.
  - Ảnh OpenAI chuyển sang **gpt-image-2** (gpt-image-1 đã bị OpenAI tắt), tự đổi cài đặt cũ.
- **Thumbnail khi xuất** (hộp Xuất và Mẫu nhanh):
  - Bật «Tạo thumbnail», ghi kiểu ảnh muốn có. Ví dụ: «mặt người ngạc nhiên, nền đỏ».
  - Claude chọn khung hình hợp ghi chú. AI OpenAI vẽ lại khung đó **không chữ**. App tự dán tít hook (sửa được) đúng dấu tiếng Việt.
  - Lưu `<tên video>_thumb.jpg` cạnh video: video ngang 1280×720 (chuẩn YouTube), video dọc theo khung video. Hộp Xuất hiện ảnh xem trước + nút «Tạo lại».
  - Chưa có khoá ảnh OpenAI → khung hình gốc + tít (miễn phí).
  - Hộp Xuất ghi tiền mỗi thumbnail (ảnh AI + Claude chọn khung), tính theo bảng giá gpt-image-2.
- **Claude ra lệnh (MCP)**: Mẫu nhanh nhận thêm cảnh mở đầu, box tin tức, ghi chú và `export.thumbnail`. Kết quả job trả đường dẫn thumbnail.
- **Clip quay nghiêng tự xoay thẳng** (trên Mac): máy quay ghi sai hướng làm người trong clip nằm nghiêng ở mọi trình phát.
  - App nhận ra theo góc nghiêng mặt người (Apple Vision, offline, miễn phí).
  - Clip được xoay thẳng trên timeline, phóng vừa khung và căn theo mặt người. File gốc không đổi.
  - Áp dụng cho Mẫu nhanh, Edit theo mẫu, Từ thư mục dự án và montage. App báo tên file đã xoay.
- **Sửa lỗi**: AI thị giác thỉnh thoảng báo «không đọc được khung hình» khi xem nhiều clip cùng lúc.

## [0.8.0] — 2026-12-09
**Edit theo mẫu, Cài đặt kiểu CapCut, kiểm tra và nối các AI với nhau, khung an toàn mạng xã hội.**

- **Edit theo mẫu** (thẻ mới ở màn hình chính):
  - Thả 1–5 clip mẫu, dán link TikTok / YouTube hoặc gõ câu lệnh. App học phông chữ, kiểu chữ, hiệu ứng chữ, nhịp cắt, chuyển cảnh, màu, nhạc, SFX (cả lúc nào chèn) và âm lượng, rồi dựng video của bạn theo đúng kiểu đó.
  - Thiếu phông, nhạc hoặc SFX thì app hỏi «Bạn có muốn tải không?». Phông tải từ Google Fonts (có tiếng Việt). Nhạc và SFX lấy bản miễn phí bản quyền giống mẫu nhất. Clip là của bạn thì dùng được âm thanh gốc.
  - Phông trả phí (SVN-, UTM-…) được thay bằng phông gần nhất, hoặc bạn chọn file phông của mình.
  - Đoạn nhạc bùng nổ được canh đúng chỗ như trong mẫu. Tỉ lệ cắt thẳng / chuyển cảnh giống mẫu. Từ khoá, số, giá được tô màu như mẫu.
- **Cài đặt kiểu CapCut**:
  - Cột trái có 5 mục: Cài đặt AI, Giọng đọc, Nguồn media & nhạc, Hiệu năng, Chung. Có ô «Tìm cài đặt…» (gõ không dấu vẫn ra).
  - Mới: trần chi phí mỗi lần dựng và độ sâu của Claude đạo diễn, xem / dọn bộ nhớ đệm, chỉnh thời gian tự lưu.
- **Tình trạng & liên kết AI** (Cài đặt AI, trên cùng):
  - Bấm «Kiểm tra tất cả» để app gọi thử từng AI đã cấu hình: Claude, giọng Vbee / ElevenLabs / FPT / Viettel, Replicate, Pexels, Pixabay, ComfyUI, whisper. Chỉ dùng lệnh miễn phí (Claude khoảng 0,0001 USD), không tạo video, không đọc giọng.
  - Mỗi dịch vụ hiện chạy tốt, cần nối hay lỗi, kèm lý do cụ thể. Ví dụ: token bị từ chối, giọng không có trong tài khoản, thiếu khoá.
  - Bảng «Liên kết giữa các AI» cho thấy AI nào đang dùng kết quả của AI nào.
  - Chỗ chưa nối có nút «Nối tất cả»: bật AI thị giác bằng khoá Claude sẵn có, bật whisper.cpp đã cài trên máy.
- **Các AI dùng kết quả của nhau**:
  - Bộ não dựng video gặp cảnh thiếu B-roll thì Claude viết mô tả hình, Replicate (hoặc Pexels / Pixabay / ComfyUI) tạo hay tìm footage, rồi app gắn đúng chỗ trống.
  - Clip Replicate đã tạo được dùng lại khi dựng lại, không tốn tiền lần hai.
  - Giọng Vbee / Viettel / FPT được whisper nghe lại, nên phụ đề và karaoke khớp từng chữ.
- **Đóng timeline thì về trang chủ** như CapCut:
  - Nút «Trang chủ» ở góc trái, hoặc nút đóng cửa sổ khi đang sửa dự án, đưa bạn về màn hình tạo / mở dự án. Có thay đổi chưa lưu thì app hỏi Lưu / Không lưu / Huỷ.
  - Ở trang chủ, bấm đóng thì thoát app như trước.
- **Khung an toàn mạng xã hội** (nút khung ở dưới trình phát):
  - Video dọc: TikTok, YouTube Shorts, Instagram Reels, Facebook Reels. Video ngang: YouTube, Facebook.
  - Tô vùng bị nút thích / bình luận, tên kênh, mô tả, thanh điều khiển che, và khoanh đỏ chữ đang bị che.
  - «Quét cả video» liệt kê mọi chữ bị che. «Sửa» / «Sửa tất cả» thu hẹp hoặc dời chữ vào khung an toàn (Hoàn tác được).
- **Sửa lỗi**:
  - Lấy danh sách giọng Vbee không còn báo «fetch failed» trên máy không phân giải được tên miền vbee.vn.
  - SFX dài (riser…) không còn đè SFX kế tiếp trên cùng track. SFX bị vướng tự sang track SFX thứ hai.

## [0.7.2] — 2026-12-05
**Tự cài nhận lời nói (whisper.cpp) bằng một nút bấm.**

- **Nút «Tự cài nhận lời nói»** ở Cài đặt AI, ở Mẫu nhanh (thân «Giọng của mẫu») và ở Dựng video bằng AI:
  - Windows: app tự tải whisper.cpp và model tiếng Việt large-v3-turbo (tổng khoảng 883 MB), cài vào máy rồi bật luôn. Không phải tự giải nén hay gõ đường dẫn.
  - Mac: app hướng dẫn chạy `brew install whisper-cpp`, sau đó tự tải model.
  - Máy đã có whisper.cpp thì chỉ cần bấm «Bật».
- **Tải an toàn**:
  - Có thanh tiến độ, tốc độ, thời gian còn lại và nút Huỷ.
  - Mạng rớt hoặc tắt app giữa chừng thì lần sau tải tiếp phần còn lại.
  - File tải về được kiểm mã sha256. App kiểm chỗ trống ổ đĩa trước khi tải.
  - Đóng hộp thoại thì app vẫn tải tiếp.
- **Windows thiếu bộ Microsoft Visual C++**: app báo ngay sau khi tải chương trình (9 MB), trước khi tải model, và có nút «Tải bộ VC++».
- Model nhận lời bản q8_0 chạy nhanh hơn trên máy không có card đồ hoạ, độ chính xác gần như bản gốc 1,6 GB.

## [0.7.1] — 2026-12-04
**Sửa lỗi văng app trên Windows, lỗi giọng Vbee «400 Bad Request».**

- **Giọng Vbee**:
  - Vbee báo «Bad Request» không rõ lý do → app tự gửi lại bản gọn (bỏ nhịp ngắt, nhấn nhá). Vẫn lỗi thì đọc bằng giọng Realtime cùng người đọc (VD Thảo Trinh).
  - Hết cách thì báo lỗi kèm việc cần kiểm tra: hết ký tự / hết hạn gói, giọng không có trong gói, token và App ID không cùng ứng dụng.
  - Token / App ID dán kèm dấu nháy, chữ «Bearer », ký tự vô hình (hay gặp khi copy trên Windows) được tự làm sạch. Dán ngược hai ô cũng tự đổi lại.
- **Không còn văng app trên Windows**:
  - Bản mới tải xong không tự cài lúc tắt app nữa: trình cài chạy ngầm từng tắt luôn app khi bạn mở lại ngay. Bấm «Khởi động lại để cập nhật» để cài.
  - Thả file video ra ngoài Timeline không còn làm mất cả giao diện.
  - Giao diện bị lỗi / hết bộ nhớ thì tự tải lại (dự án có bản tự lưu), không còn cửa sổ trống.
  - Card đồ hoạ làm văng app nhiều lần thì lần mở sau tự chạy không tăng tốc phần cứng.
  - Mở thư mục hàng trăm clip: tạo ảnh thu nhỏ / sóng âm lần lượt, không mở hàng trăm FFmpeg cùng lúc.
  - Bớt tốn RAM khi xem trước: bộ nhớ chữ giới hạn theo dung lượng, ảnh lâu không dùng được nhả ra.
  - File bị Windows Defender giữ tạm không còn làm job lỗi. Job đang chạy dừng hẳn khi tắt app, mở lại thì chạy tiếp.
  - Sửa thêm: ổ mạng (\\NAS\…), đường dẫn khác hoa / thường, file quay điện thoại hơi hỏng, bản ghi rất dài khi nghe lời.
- **Nhật ký lỗi**: app ghi `nsv-edit.log`. Gặp lỗi thì vào Cài đặt → **Mở thư mục nhật ký**, gửi file này cho người hỗ trợ.

## [0.7.0] — 2026-12-04
**Mẫu nhanh Thời sự kiểu «Hóng biến»: Claude làm bộ não — nghe lời người trong clip, chọn đoạn hay, chọn nhạc theo hook.**

- **Kiểu chữ «Hóng biến»** (mặc định; chọn *Bản tin* để giữ kiểu cũ):
  - **Khung tít** ở hook: nhãn đỏ (CHẤN ĐỘNG, NÓNG, TOANG THẬT RỒI, BIẾN CĂNG…) đè mép trên hộp trắng viền đậm, chữ đỏ in hoa. Đặt ở dưới hoặc trên.
  - Nhãn *Claude chọn*, chọn sẵn, tự gõ, hoặc không nhãn. Để trống tít thì Claude viết từ lời hook (chưa kết nối Claude: dùng chính lời hook).
  - **Chữ tóm ý 2 dòng** ở trên: dòng 1 trắng viền đen, dòng 2 đỏ to hơn, hiện trễ một nhịp. CTA cũng 2 dòng: gõ `SĂN NGAY TRÊN LIVE | 10H TỐI NAY`.
  - **Phụ đề hiện từng cụm chữ** to, in hoa, viền đen, từ đang nói tô đỏ. Chỉ áp cho lần dựng mẫu, không đổi style của bạn.
- **Thân «Giọng của mẫu (Claude chọn lời)»**:
  - App nghe lời nói trong từng clip (whisper.cpp trên máy, nghe một lần rồi nhớ).
  - Claude chọn các đoạn hay nhất nối tiếp hook: mở bằng câu phản ứng mạnh, bỏ câu ậm ừ, không bịa. Mỗi bản mở đầu bằng đoạn khác nhau.
  - Giữ nguyên **tiếng thật**, có phụ đề. Claude viết chữ tóm ý từng đoạn (VD *NỒI CHIÊN KHÔNG DẦU / 199K RẺ ĐIÊNG*).
  - Nhạc nền nhỏ dưới lời, hook không lặp cảnh đã dùng ở thân.
  - App tự cắt đúng mép chữ, bỏ đoạn quá ngắn / trùng. Claude chép nguyên văn câu đã chọn để app căn đúng chữ đầu / chữ cuối, không dính chữ lửng. Thời lượng chọn là **mục tiêu**; video dài theo các đoạn lời được chọn.
  - **Cân âm lượng lời gốc**: app đo độ to từng đoạn, đưa về ngang giọng AI ở hook (≈ −16 LUFS). Tiếng livestream thu rất to không còn vọt lên so với hook.
  - Chưa kết nối Claude: app chọn đoạn lời rõ nhất theo luật.
- **Claude chọn nhạc theo hook** (mood mặc định *Tự động*):
  - Claude đọc hook, tít và lời thân, xếp hạng bài trong kho theo không khí kênh hóng biến: drama / bóc phốt → hồi hộp, giá sốc → sôi động, cảm động → piano…
  - Kho thiếu bài hợp → tìm Openverse **bằng câu tìm Claude viết** (1–2 từ; không ra bài thì tìm theo mood), tải tối đa 3 bài rồi xếp hạng lại. Vẫn chỉ nhạc cho phép dùng thương mại.
  - Mỗi bản một bài khác nhau. Không đủ bài thì job báo rõ các bản dùng chung bài. Claude chọn cả **tiếng mở màn hook** (thêm *Dừng băng, Nhịp tim, Trống dồn, Glitch, Whoosh trầm*).
  - Chọn mood cụ thể thì Claude xếp hạng trong mood đó. Chưa kết nối Claude: app đoán mood theo từ khoá của hook.
  - Bảng Job hiện bài đã dùng kèm lý do Claude chọn, và các đoạn lời đã dùng.
- **Sửa nhanh sau khi dựng**:
  - Job dựng xong thì bảng Job tự mở. Mỗi bản có nút **Mở timeline** để sửa rồi Xuất lại.
  - Nút **Sửa chữ** trên thanh trên: tìm & thay chính tả trong mọi phụ đề, tít và chữ tóm ý (khớp nguyên từ tiếng Việt có dấu), hoặc sửa từng dòng. Bấm mốc giờ để nhảy tới. Số từ không đổi thì giữ nguyên mốc karaoke. Hoàn tác bằng ⌘Z.
  - Inspector nhạc: thanh **Cả track** tăng / giảm cả track nhạc mà vẫn giữ chỗ nhạc tự nhỏ dưới lời.
- **Giọng Vbee đầy đủ, khuyên dùng** (Cài đặt AI → Giọng đọc → Vbee, hoặc ô giọng ở Mẫu nhanh và Kịch bản & Voice). Dán **Token + App ID** (tạo ở studio.vbee.vn/apps):
  - Đọc được **mọi giọng Vbee** (kể cả giọng riêng / giọng clone của bạn), không còn giới hạn 5 giọng. Câu dài tới 20.000 ký tự gửi một lần, app chờ Vbee đọc xong rồi tải về. 5 giọng có nhãn **nhanh** (*Ngọc Huyền*, *Tường Vy*, *Mai Phương*, *Lan Trinh*, *Thảo Trinh*) đọc câu ngắn gần như tức thì.
  - **Danh sách giọng lấy thẳng từ tài khoản**: tìm theo tên, lọc Nữ / Nam, Bắc / Trung / Nam, bấm ▶ **nghe mẫu miễn phí** (không trừ ký tự), bấm tên để chọn.
  - **Giọng mặc định: Thảo Trinh (44k)** — nữ miền Nam trẻ, ngọt, sáng, chọn sau khi nghe thử 16 giọng nữ. Hai giọng trùng tên được ghi thêm tần số mẫu để phân biệt: *Thảo Trinh (44k)* và *Thảo Trinh (48k)*.
  - **Tìm giọng ngọt, trẻ**: app nghe file mẫu từng giọng nữ, đo cao độ, độ lên xuống, độ sáng rồi đưa giọng nữ trẻ, ngọt, sinh động (kiểu giọng review / TikTok) lên đầu, gắn nhãn *ngọt, trẻ*. Chỉ là gợi ý — tai bạn quyết định.
  - **Giống giọng file…**: chọn một video / file âm thanh có giọng bạn thích → app xếp giọng Vbee giống nhất lên đầu.
  - **Nhịp**: *Nhanh gọn (TikTok)* (mặc định — rút ngắn chỗ nghỉ giữa câu, dấu phẩy) hoặc *Tự nhiên*. **Nhấn nhá** 0–100 cho giọng hỗ trợ.
  - **Phụ đề khớp từng chữ**: Vbee không trả mốc chữ, nên khi đã cài whisper (Nhận dạng giọng nói) app nghe lại giọng vừa tạo để phụ đề / tít chạy đúng nhịp. Chưa có whisper thì dùng mốc ước lượng như trước.
  - Cảm xúc đổi nhẹ tốc độ đọc: *Hào hứng*, *Gấp gáp* nhanh hơn, *Kịch tích* chậm lại. Claude Desktop thấy các giọng này qua `nsv_list_voices`.
  - Mạng chập chờn (lỗi DNS, rớt kết nối): app tự thử lại; mỗi lần gọi Vbee có giới hạn thời gian nên không treo. Log của app ghi từng bước (mã yêu cầu, thời gian) để dò lỗi.
  - Vẫn còn **Viettel AI** (16 giọng, dán token) ở cuối danh sách giọng.
- **Hộp chữ có viền và bóng đổ**: Inspector → nền chữ → *Viền hộp* (màu, độ dày).
- **Claude Desktop (MCP)**: `nsv_scan_source` thêm `withSpeech` để đọc lời nói trong clip. `nsv_create_videos` nhận `look`, `hook.card`, `body.form: "speech"`, `mood: "auto"`.
  - Thư mục lớn chưa nghe lần nào: `withSpeech` trả phần đã nghe được sau ~40 giây (không còn quá hạn 60 giây), app nghe tiếp trong nền; gọi lại sau 1–2 phút để có đủ.
- **Nhạc tìm online chỉ còn CC0 / PDM / CC BY.** Bỏ bài CC BY-SA, vì ghép nhạc BY-SA vào video thì cả video phải chia sẻ lại theo BY-SA.
- Bài CC BY-SA đã có trong kho vẫn giữ nguyên, nhưng app **không tự chọn** nữa. Kho nhạc ghi rõ *không tự chọn*. Muốn dùng thì chọn tay.
- Sửa lỗi: hai lần lưu trạng thái job sát nhau có thể giật mất file tạm của nhau (lỗi ngầm trong log).

## [0.6.0] — 2026-12-03
**Mẫu nhanh ⚡: từ một thư mục clip ra hàng loạt video thời sự MP4, tự động hoàn toàn. Ra lệnh được từ Claude.**

- **Mẫu nhanh ⚡** (thẻ ở trang chủ, hoặc Dựng bằng AI → *Mẫu nhanh ⚡*):
  - Chọn thư mục source và kiểu edit **Thời sự**. Beauty và Hàng loạt sắp có.
  - Chọn số video (1–20), khung hình, thời lượng (15 / 20 / 30 / 45 / 60 giây hoặc tuỳ).
  - **Hook**: gõ lời, giọng AI đọc. Chọn giọng và cảm xúc; *Tự động* thì cảm xúc theo mood nhạc. Tít chạy theo từng chữ, có tiếng *hit* mở màn.
  - **Thân**, hai dạng:
    - *Chỉ nhạc*: app canh nhạc vừa đúng tổng thời lượng.
    - *Nhạc + voice đọc tiếp*: có phụ đề lời đọc, nhạc tự nhỏ khi có lời.
  - **Mood nhạc**: Kịch tích, Tin tức, Vui vẻ, Review, Daily, Nhẹ nhàng, Hùng tráng. App tự chọn bài. Đầu thân vào đúng beat; nhạc kết ở đoạn kết tự nhiên của bài hoặc đúng phách mạnh.
  - **Chữ** (tuỳ chọn): mỗi dòng một câu, app rải đều trong thân, **mỗi dòng hiện đúng một lần**. Dòng nào không đủ chỗ thì báo ngay.
  - **CTA** (tuỳ chọn): chữ chốt mạnh + SFX chốt hạ (Cinematic hit, Boom, Bass drop, Hit, Cú đấm). Nhạc dâng lên rồi tắt đúng phách.
  - **Thanh ước lượng** cuối form hiện Hook | Thân | CTA và vị trí từng dòng chữ trước khi dựng.
  - Mỗi bản chọn clip và cảnh mở đầu khác nhau. Kho đủ bài thì mỗi bản một bài nhạc. Footage 16:9 được phủ kín khung dọc.
- **Dựng nền và tự xuất MP4**:
  - Nút **Job** trên thanh trên hiện tiến độ từng bản. Đóng hộp làm việc khác cũng được.
  - Video xuất vào `~/Movies/NSV Edit/<tên>-<thời điểm>/` (đổi được trong Cài đặt): `<tên>_v1.mp4`, ảnh xem trước, `report.json` (nhạc, clip đã dùng, thời gian từng bước), và `attribution.txt` khi có bài nhạc cần ghi nguồn.
  - Mỗi bản có dự án riêng, mở từ bảng Job để chỉnh tay hoặc *Sửa bằng lời*.
  - Tắt app mở lại vẫn thấy danh sách job.
- **Kho nhạc theo mood** (Cài đặt → *Kho nhạc theo mood*):
  - App quét kho nhạc của app và các thư mục nhạc bạn thêm, tự chấm mood từng bài theo nhịp, năng lượng và tên bài.
  - Chấm sai thì sửa tay từng bài, app nhớ.
  - Mood thiếu bài thì app tìm nhạc online trên Openverse, **chỉ lấy bài cho phép dùng thương mại** (CC0 / CC-BY), tải 2 bài vào kho. Tắt được.
- **Giọng ElevenLabs có cảm xúc**:
  - Ô chọn giọng có tìm kiếm (Adam, nam, trầm…), lọc giọng Việt **Bắc / Trung / Nam** từ thư viện cộng đồng, nghe thử.
  - Cảm xúc: Bản tin, Kịch tích, Gấp gáp, Hào hứng, Ấm áp, Nghiêm túc, Trung tính.
  - Model mặc định *Flash v2.5* (đọc tiếng Việt). *Eleven v3* biểu cảm mạnh nhất.
- **Ra lệnh từ Claude (MCP)** (Cài đặt → *Kết nối Claude (MCP)*):
  - Bấm **Cài vào Claude Desktop**, hoặc copy lệnh để thêm vào Claude Code.
  - Rồi nói với Claude, ví dụ *«Tôi vừa chép clip vào ~/Footage/Bao-lu, dựng 3 video thời sự 30 giây, nhạc kịch tính, có CTA»*. Claude tự xem source, viết hook / chữ / CTA, gọi app dựng và trả về file MP4.
  - App không cần mở cửa sổ: chạy nền khi Claude gọi, rảnh 10 phút thì tự tắt.
  - Cổng điều khiển chỉ nhận lệnh trong máy này, có mã bảo vệ, tắt được bất cứ lúc nào. Cài vào Claude Desktop chỉ thêm mục `nsv-edit`, giữ nguyên các mục khác và có bản sao lưu.
- **Nhanh hơn**:
  - Xuất video 1080p 20 giây: 16,4 → 6,6 giây.
  - Footage 4K đặt vào khung dọc: phần nằm ngoài khung được cắt bỏ trước khi chỉnh màu (4K: 14,7 → 12,6 giây).
  - Hiệu ứng zoom (Ken Burns) nhanh gấp 2,6 lần.
  - Đọc source: đo chuyển động và lưới khung hình trong một lượt giải mã (nhanh gấp 2). Footage 4K HEVC giải mã bằng phần cứng.
  - Source đã phân tích được nhớ lại, lần dựng sau không phân tích lại.
  - Mẻ 3 video × 20 giây: bước dựng + xuất từ ~51 giây còn ~32 giây.
  - Hình xuất ra như trước, khác biệt không nhìn thấy được.
- **Sửa lỗi**: xuất video từ footage H.264 khi bật tăng tốc phần cứng có thể **mất khung hình** (clip Sony XAVC 4K mất 16/228 khung). Giờ giải mã phần cứng chỉ dùng cho HEVC / ProRes, nơi nó nhanh hơn và đủ khung.

## [0.5.2] — 2026-12-03
**Ô Ghi nhanh và Dặn AI cách edit hiện ngay khi mở hộp Dựng.**

- Mở **Dựng video bằng AI** là thấy ngay mục **Kịch bản** (*File trong thư mục* / **Ghi nhanh**) và ô **Dặn AI cách edit**, không phải chọn thư mục dự án trước.
- Gõ lời voice trước cũng được: app đếm ngay số cảnh, câu voice, câu host và thời lượng đọc. Chọn thư mục sau để AI lấy hình (B-roll, ảnh sản phẩm, file quay host).
- Nội dung đã gõ được giữ nguyên khi chọn thư mục, kể cả khi thư mục đó có bản nháp cũ hoặc có sẵn file kịch bản.

## [0.5.1] — 2026-12-03
**Ghi nhanh lời voice và cách edit ngay trong hộp Dựng — không cần file kịch bản.**

- Hộp **Dựng video bằng AI** (chế độ *Thư mục dự án*) có thêm mục **Kịch bản** với hai lựa chọn: *File trong thư mục* hoặc **Ghi nhanh (không cần file)**. Thư mục chưa có file kịch bản thì app tự chọn *Ghi nhanh*.
- Cách gõ trong ô **Ghi nhanh**:
  - Mỗi dòng là một câu **voice**. Có file thu sẵn ở `03_Voice` khớp lời thì app dùng file đó, không thì AI đọc bằng giọng chọn bên dưới.
  - Dòng trống = sang **cảnh mới**.
  - `Host:` ở đầu dòng = câu host nói trước máy, lấy từ file quay host. Chưa quay thì AI đọc thay.
  - `Chữ:` = chữ trên màn hình, ví dụ `Chữ: TIÊU ĐỀ: CHẤN ĐỘNG`, `Chữ: NHẤN MẠNH: …`, `Chữ: GIÁ: 2.490K → 1.290K`.
  - `Hình:` = gợi ý hình để AI chọn B-roll.
  - Ngay dưới ô, app đếm số cảnh, câu voice, câu host, chữ trên màn hình và thời lượng đọc ước tính. Nội dung đang gõ được lưu nháp theo từng thư mục.
- Ô **Dặn AI cách edit** (không bắt buộc), ví dụ *"kiểu tin nóng giật tít, zoom vào sản phẩm khi nói giá"*:
  - Claude đạo diễn làm theo lời dặn, ưu tiên hơn quy tắc của kiểu edit.
  - *Sửa bằng lời* sau khi dựng vẫn nhớ lời dặn này.
  - Bộ não offline chưa làm theo được và sẽ báo rõ.

## [0.5.0] — 2026-12-03
**Bộ não dựng mới: app tự dựng 100%; chỉnh tay chỉ còn để dự phòng.**

- **Trang Kịch bản & Voice** (nút *Kịch bản & Voice* ở thanh trên, hoặc thẻ ở trang chủ):
  - **Claude viết kịch bản** từ thông tin sản phẩm, giá, ưu đãi, ngày live, sale kit dán vào hoặc file .pdf / .docx / .xlsx. Viết 1–3 phương án, đúng mẫu NSV, tách câu *Host nói trước máy* và câu *Voice đọc thuyết minh*.
  - **Bảng kịch bản sửa trực tiếp**: thêm, xoá, nhân đôi, đổi thứ tự cảnh. App ước thời lượng đọc từng cảnh so với mục tiêu và bắt lỗi ngay khi sửa. Ô **Sửa bằng lời** để Claude sửa cả bảng. Lưu .xlsx vào `01_Kich-ban`.
  - **Tạo voice ngay dưới bảng**:
    - Chọn giọng: giọng máy miễn phí, FPT.AI, ElevenLabs hoặc API kiểu OpenAI. Có nút nghe thử.
    - Tạo / nghe / tạo lại từng câu, hoặc nghe cả bài.
    - File lưu vào `03_Voice/AI`. Lúc dựng app dùng lại, không tạo lại.
  - Nút **Dựng video** mở hộp Dựng, chọn sẵn thư mục dự án và đúng phương án đang mở.
- **Mỗi câu tự tìm nguồn tiếng**, thứ tự ưu tiên:
  1. Lần quay host khớp câu.
  2. Đoạn khớp trong file voice thu riêng (`03_Voice`, một file đọc nhiều câu cũng được).
  3. Giọng AI đọc.

  Nhờ vậy trong một video có thể vừa có câu host nói trước máy, vừa có câu voice đọc phủ B-roll.
  - Câu host chưa quay được thì AI đọc thay và đánh dấu *nên quay bổ sung*.
  - Đoạn voice luôn được phủ kín B-roll, nhạc tự nhỏ lại khi có lời.
  - Báo cáo ghi rõ từng câu lấy tiếng từ đâu: Host / Voice / AI đọc. Đổi được sang đoạn voice hoặc bản AI khác bằng một chạm.
- **Source thô lẫn lộn vẫn dùng được**:
  - Clip có người nói nhưng không khớp kịch bản → dùng làm B-roll, tắt tiếng.
  - File âm thanh không khớp câu nào (ví dụ bài hát) → coi là nhạc, không đọc nhầm thành voice.
  - Thẻ *AI hiểu được* cho biết trước bao nhiêu câu lấy host / voice / AI. Hộp Dựng có ô *Câu chưa có tiếng → AI đọc* và chọn giọng cho lần dựng đó.
- **Mục Màu riêng** (tab *Màu* ở cột trái):
  - Trên: màu toàn bài. Dưới: màu clip đang chọn.
  - Bảng Thuộc tính chỉ còn tóm tắt màu và nút mở mục Màu.
- **Chế độ Thư mục dự án** (Dựng bằng AI → *Thư mục dự án*). Chỉ cần chọn một thư mục: app tự tìm kịch bản, các lần quay host, B-roll, ảnh sản phẩm, nhạc và clip mẫu.
  - Thẻ **AI hiểu được** hiện trước khi dựng: số cảnh, câu thoại, file quay, file voice, B-roll, nguồn tiếng dự kiến, lỗi kịch bản và chi phí Claude ước tính.
  - Thư mục lộn xộn vẫn dùng được, kể cả dự án Premiere. App tự bỏ qua Auto-Save, Media Cache, ảnh chụp khung hình review và các file trùng.
- **Hiểu kịch bản đúng vai trò từng cột**:
  - *Lời thoại Host* là xương sống của bản dựng.
  - *Voice* là câu đọc thuyết minh, phủ B-roll.
  - Kịch bản cũ chỉ có một cột *Lời thoại* chung vẫn dùng được: app tự chọn lấy host hay voice. Muốn chỉ định thì ghi `Host:` / `VO:` ở đầu câu.
  - *Hình ảnh/Diễn xuất* là mẫu cho diễn xuất, hiệu ứng chữ và cách sản phẩm xuất hiện.
  - *Text trên màn hình* thành chữ đồ hoạ: giá cũ gạch → giá mới nảy lên, mã SP, ngày giờ, voucher, lời kêu gọi, đếm ngược.
  - File có nhiều kịch bản: app tự chọn kịch bản khớp với lời đã quay.
  - App bắt lỗi kịch bản trước khi dựng: chỗ trống kiểu "4.XXX", giá ở lời thoại lệch với cột chữ.
- **Nghe thật**:
  - Nhận lời nói kiểu mới, chống "bịa" (whisper không còn chèn câu lạ vào các lần quay).
  - Nhận ra câu đọc số cảnh "Cảnh 2 lần 3".
  - Khớp số đọc bằng chữ với số viết ("1 triệu rưỡi" = 1.500K).
  - Câu nói lệch chữ kịch bản vẫn khớp được.
  - Đầu và cuối câu được cắt đúng mép chữ, giữ cả "nha, nhé, đó".
- **Nhìn thật**: Claude xem lưới khung hình từng shot (loại shot, sản phẩm, mã SP thấy trên hình, mờ/rung, vị trí mặt) và tự xem lại khung hình khi cần trước khi quyết định.
- **Claude đạo diễn (Opus 5.5)**:
  - Tự chọn lần quay tốt nhất cho từng câu, B-roll, chữ đồ hoạ, hiệu ứng.
  - Tự dựng thử và kiểm tra lỗi rồi mới nộp bản dựng.
  - Có trần chi phí mỗi lần dựng; chi phí hiện trong báo cáo.
  - Chưa kết nối Claude thì app dùng **bộ não offline** (vẫn tự chọn lần quay, B-roll, chữ, nhạc, màu).
- **Luật dựng mới**:
  - Cả cảnh lấy từ một file quay, nối liền mạch.
  - 2 giây đầu luôn thấy mặt host.
  - Không bao giờ chèn ảnh tĩnh có người.
  - Cảnh chưa quay được dựng bằng **video** B-roll cùng chữ của kịch bản, thay cho ảnh tĩnh.
  - Ảnh nhỏ, mờ bị loại.
  - Chữ đồ hoạ không đè mặt, không đè phụ đề; giá mới thay giá cũ đúng lúc host nói.
- **Báo cáo bản dựng** (tab AI dựng), mỗi cảnh một thẻ:
  - Lần quay đang dùng và các lần quay khác: bấm một chạm là **đổi lần quay** (không gọi AI).
  - Cảnh thiếu gì, lỗi cần xem lại; bấm để tới đúng chỗ trên timeline.
- **Sửa bằng lời**: gõ ví dụ "cảnh 2 lấy lần quay khác, giá to hơn", Claude sửa đúng chỗ đó rồi dựng lại.
  - Mọi lần dựng lại đều giữ màu toàn bài, các clip bạn tự thêm và chữ bạn đã sửa.
  - Ctrl+Z để quay lại bản trước.
- **Chỉnh màu toàn bài** (tab *Màu*):
  - Chọn look, chỉnh cường độ, sáng / tương phản / bão hoà / ấm–lạnh.
  - Nút **Tự cân màu** chỉnh từng clip về trung tính.
  - Nút **Khớp màu clip mẫu**.
  - Màu xem trước giống màu khi xuất, và không làm đổi màu chữ.
- **Học theo clip mẫu**: đặt video mẫu vào thư mục *07_Clip-mau*. App học nhịp cắt (độ dài B-roll), khớp màu theo mẫu, và Claude dựng theo cảm giác của mẫu.
- **Học từ chỗ bạn sửa**: sau khi xuất video, bộ não Kiểu Edit ghi lại các chỗ bạn đổi lần quay, cắt ngắn B-roll, xoá ảnh, đổi cỡ hoặc vị trí chữ. Claude dùng các bài học này ở lần dựng sau.
- **Quy trình chuẩn NSV**:
  - Nút **Tạo dự án chuẩn** tạo sẵn các thư mục 01_Kich-ban, 02_Quay-Host, 03_Voice, 04_B-roll, 05_San-pham, 06_Nhac, 07_Clip-mau kèm kịch bản mẫu.
  - Nút **Tải kịch bản mẫu** (.xlsx): cột Lời thoại Host và cột Voice tách riêng, kèm sheet Luật quay (có luật thu voice).
  - Hướng dẫn chi tiết trong `docs/QUY-TRINH-NSV.md`.
- Chữ đồ hoạ mới: hiện theo lời đọc (từng chữ / dòng / mục), bộ đếm số và đếm ngược, gạch giá có chuyển động, tô màu từ khoá.
- Sửa: clip bộ đếm để chữ trống bị bỏ mất khi xuất video.
- **Kho tài nguyên lớn hơn nhiều**:
  - **71 kiểu chuyển cảnh** (trước 29), chia 6 nhóm: cơ bản, trượt & đẩy, quét, hình khối, chuyển động, hiệu ứng. Mới có:
    - trượt chéo 4 hướng; đẩy (clip cũ bị đẩy ra);
    - quét chéo, gợn sóng, răng cưa, ngược kim đồng hồ, quạt, chong chóng, sọc chéo; rèm và thanh trượt so le;
    - mở/khép lục giác, tam giác, chữ thập, chữ X; khép vòng tròn, khép hình thoi; tan ô ngẫu nhiên;
    - nảy vào, xoáy vào, xoay ngược, phóng nhoè, lia nhanh lên/xuống, rung lắc;
    - chớp đen, loé cam (cháy phim).

    Xem trước giống hệt khi xuất.
  - **159 sticker**:
    - Nhóm mới **Lễ Tết**: Tết, lì xì, 8/3, 20/10, Trung thu, Noel, Halloween, sinh nhật, khai trương, Quốc khánh.
    - Hình mới: tem răng cưa, con dấu, băng rôn, hộp chữ, tia sét, vương miện, khung ngắm, mũi tên cong, con trỏ, chuông, pháo giấy, bong bóng suy nghĩ.
    - Bán hàng: −10% … −70%, 11.11, 12.12, Black Friday, xả kho, chốt đơn, mua 1 tặng 1, COD, trả góp 0%, sắp hết hàng…
    - Mạng xã hội: chia sẻ, lưu lại, bấm chuông, inbox, gõ "1", xem bình luận ghim, phần 2, đang live…
  - **77 template dựng sẵn** (trước 8), lọc theo nhóm: Bán hàng, Kêu gọi, Review & SP, Mở đầu & kết, Thông tin, Mạng xã hội, Lễ Tết. Ô xem trước hiện cả chữ mẫu.
  - **43 kiểu chữ** (trước 16): hộp đỏ / đen / trắng, vàng kim, chữ viền, số lớn, giá cũ gạch, tin tức, karaoke, neon, retro, cảnh báo, hotline, tô từ khoá…
  - **72 SFX** (trước 30). Thêm hai nhóm mới:
    - **Game 8-bit**: power-up, laser, nổ, game over, chiến thắng, chọn mục.
    - **Đời thường**: gõ cửa, bước chân, chuông điện thoại, giọt nước, gió, báo thức, bút viết, lật giấy.

    Thêm cả whoosh kép, dừng băng, bass drop, cú đấm, cồng, phép thuật, trống dồn, rimshot, lên cấp…
- Lưu ý: dự án lưu bằng 0.5.0 (định dạng 1.3.0) không mở được bằng bản app cũ hơn.

## [0.4.5] — 2026-12-02
- **Mac tự cập nhật**: từ bản này, máy Mac tự tải bản mới chạy ngầm. Bấm **Khởi động lại để cập nhật**, hoặc cứ tắt app, là bản mới tự thay vào thư mục Applications; không còn phải tải file .dmg và kéo thả. Bản mới được kiểm tra toàn vẹn (sha512) và chữ ký trước khi cài; lỗi giữa chừng thì giữ nguyên bản cũ. Sau mỗi lần cập nhật, Mac có thể hỏi mật khẩu máy một lần để mở API key đã lưu — chọn **Luôn cho phép**. (Lần này vẫn cần cài tay một lần từ bản 0.4.2.)
- **Đổi tên thành NSV Edit**, logo Magic làm biểu tượng app. Dự án, cài đặt, bộ não Kiểu Edit, API key giữ nguyên. Trên Mac, app mới có tên "NSV Edit"; bản "AI Edit Studio" cũ có thể xoá sau khi mở bản mới.
- **Dựng montage chỉ nhạc + video** (Dựng bằng AI → *Chỉ nhạc + video*): chọn thư mục video/ảnh + 1 bài nhạc, chọn độ dài (tự động / 15–60 giây). App đo chuyển động từng clip. Khi đã kết nối Claude, Claude xem lưới khung hình của mọi clip để hiểu video có gì, đoán chủ đề, chọn khoảnh khắc đáng giá, bỏ đoạn thừa và sắp mạch kể. Mỗi khoảnh khắc được canh đúng giây có hành động (vd lúc thả đồ ăn vào nồi), điểm cắt bắt theo nhịp nhạc, kết thúc tròn câu nhạc. App còn tự tông màu, chuyển cảnh, whoosh, chữ mở đầu và lời kêu gọi theo thương hiệu. Chưa kết nối Claude thì app tự chọn theo chuyển động và độ sáng hình. Tuỳ chọn giữ tiếng gốc của video.
- **Kho SFX** (tab SFX): 30 hiệu ứng âm thanh tạo ngay trên máy, không bản quyền (whoosh, riser, pop, click, ding, boom, tada, cash, shutter, vỗ tay…), nghe thử và thêm vào timeline. Nút **Whoosh chuyển cảnh** và **Pop cho sticker** gắn tự động. **SFX của tôi**: nhập file riêng hoặc tải từ Pixabay ngay trong app.
- **Chỉnh màu HSL**: 8 dải màu (đỏ, cam, vàng, lục, lục lam, lam, tím, hồng tía), mỗi dải chỉnh được sắc độ / bão hoà / độ sáng (vd làm xanh lá dịu lại, da cam ấm hơn). Thêm thanh **Trắng / Đen** để tăng giảm vùng sáng nhất và tối nhất. Xem trước khớp với khi xuất.
- **Hiệu ứng âm thanh** cho clip video và âm thanh (Thuộc tính → Hiệu ứng âm thanh), gồm 19 kiểu: giọng chuột / em bé / trầm / quái vật / robot, tiếng vọng, hội trường, dưới nước, điện thoại, radio cũ, loa phóng thanh, lo-fi, tăng bass, hợp xướng, rung giọng, nhấp nháy, giọng rõ, khử ồn, đều tiếng. Nghe được ngay khi phát, xuất ra áp đúng hiệu ứng.
- Bộ cài Mac được ký ad-hoc: không còn báo "app bị hỏng và không thể mở" khi tải về; lần đầu chỉ cần bấm **Vẫn mở** trong Cài đặt hệ thống → Quyền riêng tư & Bảo mật.
- **A-roll chọn lần quay tốt nhất**: quay nhiều clip theo kịch bản (kể cả quay hỏng, quay lại) → AI nhận dạng lời nói, chọn đúng câu, đúng lần quay khớp kịch bản, cắt gọn đầu/cuối câu.
- **Kịch bản dạng bảng** (Word .docx và **Excel .xlsx**): mỗi hàng là một phân cảnh, không còn biến tiêu đề cột/chỉ dẫn thành phụ đề; file có nhiều kịch bản → chọn kịch bản muốn dựng ngay trong hộp thoại.
- Thêm nhiều clip tự quay mà chưa bật nhận dạng giọng nói → hộp thoại cảnh báo và có nút **Bật whisper.cpp** (app tự tìm whisper.cpp + model đã cài); Cài đặt AI cũng tự điền đường dẫn khi chọn whisper.cpp.
- Sửa khung đen chớp giữa các clip trên track chính khi xuất video.
- Nhạc nền ngắn hơn video → tự lặp cho đủ, không còn tắt nhạc trước khi hết video.
- Ảnh không tên rõ ràng không còn bị chèn nhầm sản phẩm khác mã (A-091 dưới chữ của mã khác).
- Đường dẫn file hiển thị đúng (dấu "/" không nhảy ra cuối); bấm dựng là tự cuộn tới tiến trình; hộp chọn file mở lại thư mục vừa chọn; tên thư mục dự án theo giờ máy thay vì giờ UTC.
- **Đọc hiểu kịch bản đúng vai trò từng cột**: chỉ cột *lời thoại* là lời nói (chọn câu, làm phụ đề); cột *Hook / phân cảnh* thành tên phân cảnh, cột *hình ảnh / diễn xuất / góc máy / ghi chú* thành gợi ý chèn cảnh, cột *text* thành chữ trên màn hình. Chỉ dẫn trong ngoặc "(cười, chỉ vào nồi)" và nhãn "Host:" không còn bị đọc/thành phụ đề. Hộp thoại hiện rõ cột nào dùng vào việc gì.
- **Không tự đọc kịch bản bằng giọng AI khi đã có video tự quay**: app tự tìm clip người nói trong thư mục media và dùng làm voice (A-roll); clip người nói & video đã dựng sẵn không còn bị chèn làm hình minh hoạ tắt tiếng.
- **Mắt Thần** (offline trên Mac, dùng Apple Vision): xem từng ảnh/video nguồn — người nói, có người, sản phẩm, ảnh chữ, cảnh, video đã dựng — và đọc chữ trên hình (kể cả tiếng Việt, mã sản phẩm). Nhãn hiện ngay trên ảnh thu nhỏ; nút **AI xem** chạy Mắt Thần trước, rồi mới tới AI thị giác (nếu có cấu hình). Ảnh tên chung chung nhưng có in mã sản phẩm vẫn được chèn đúng chỗ.
- **Chữ không che mặt người mẫu**: tiêu đề và phụ đề tự tránh vùng mặt (Mắt Thần biết vị trí mặt trong từng clip), tiêu đề cũng không đè phụ đề.
- **Proxy xem trước**: video 4K / HEVC / ProRes / bitrate cao trên timeline tự có bản nhẹ 540p chạy nền → xem & tua mượt; xuất video vẫn dùng file gốc. Tắt/bật trong Cài đặt.
- **Xuất video nhanh gấp ~3 lần**: dựng song song nhiều khúc theo số nhân CPU, ảnh tĩnh chỉ giải mã một lần, trộn âm thanh song song với hình; tăng tốc GPU (Mac: VideoToolbox; Windows: NVIDIA NVENC / Intel Quick Sync / AMD AMF — tự dò, lỗi thì tự chuyển về mã hoá phần mềm).
- **Bộ não Kiểu Edit**: tự học sau mỗi lần xuất video (bỏ qua bản AI chưa sửa và bản đã học), mỗi lần học/lưu đều cất phiên bản cũ — xem và **quay lại** bất kỳ phiên bản nào; **xuất/nạp cả bộ não (.aibrain)** để mang sang máy khác hoặc gửi đồng nghiệp.
- Sửa lỗi **Học từ dự án** không lưu được (âm thầm thất bại) khi dự án dùng từ 2 kiểu chuyển cảnh hoặc có hiệu ứng phủ.
- **Chỉnh trực tiếp trên khung hình**: bấm vào hình/chữ trong khung xem trước để chọn, kéo để dời, kéo góc để phóng to/thu nhỏ, núm xoay để xoay; chữ có thêm khung chỉnh cỡ chữ & bề rộng dòng; tự hút vào giữa khung.
- **Bộ chỉnh màu**: phơi sáng, tương phản, vùng sáng/tối, nhiệt độ, tint, bão hoà, hue, fade, tối góc + 12 bộ lọc dựng sẵn (Tươi sáng, Ẩm thực, Sản phẩm trong, Da đẹp, Điện ảnh…) với cường độ; xem trước ≡ khi xuất.
- **Proxy theo từng file**: chuột phải media → tạo proxy / không dùng proxy cho file đó; nhãn **P** trên file đã có bản nhẹ.
- **Kết nối Claude**: dán API key, bấm Kiểm tra & kết nối (key mã hoá trong Keychain/DPAPI) → bật chế độ **Claude đạo diễn toàn bộ**: Claude chọn chữ lớn trên màn hình, sticker, chuyển cảnh và tông màu từng cảnh, lời kêu gọi cuối video.
- **Copy style từ video mẫu** (tab Kiểu edit): kéo thả video mẫu → app đo nhịp cắt, tông màu; có Claude thì xem khung hình để chép cả kiểu phụ đề (phông, màu, viền, nền, tô từng từ, vị trí), chữ tiêu đề, mức dùng sticker, chuyển cảnh, hiệu ứng phủ, zoom, nhạc → tạo kiểu edit mới và chọn luôn cho lần dựng AI sau.
- **Bộ nhận diện thương hiệu** (tab Thương hiệu): đọc guideline PDF bằng Claude hoặc tự nhập màu, phông (nạp file phông riêng), logo, slogan, hotline, quy tắc; xuất/nạp file **.aibrand** để chia sẻ. Khi dựng AI: phụ đề/tiêu đề theo phông & màu thương hiệu, logo suốt video, hotline cuối video.
- **Sticker**: thư viện sticker vẽ sẵn (bán hàng, chỉ dẫn, mạng xã hội, emoji…), đổi màu theo thương hiệu, nạp sticker/ảnh PNG của bạn; chuyển động (nảy, lắc, nhịp tim, trôi…) và hiệu ứng bật vào.
- **Kiểu chữ & template dựng sẵn**: 16 kiểu chữ có sẵn + kiểu chữ theo thương hiệu + **Lưu kiểu chữ này** để dùng lại; 8 template (combo giảm giá, flash sale, freeship, hotline, intro logo, theo dõi, mở hộp, tính năng) và **lưu cụm clip đang chọn thành template**.
- **Nhạc**: mở YouTube Audio Library, Pixabay Music, TikTok Commercial Music Library / nhạc thịnh hành, YouTube Music ngay trong app (đăng nhập 1 lần, app nhớ) — bài tải về tự vào dự án kèm nhãn giấy phép. **Kiểm tra bản quyền** nhạc: giấy phép nguồn tải, mã ISRC/hãng đĩa, tên file, tuỳ chọn nhận diện bài hát bằng AudD; nhãn ✓ / © / ? trên từng file và cảnh báo khi xuất video có nhạc bản quyền.

## [0.4.4] — không phát hành
Bản build bị GitHub huỷ do thiếu máy Mac chip Apple; toàn bộ thay đổi nằm trong 0.4.5.

## [0.4.3] — không phát hành
Bản build bị GitHub huỷ do thiếu máy Mac chip Apple; toàn bộ thay đổi nằm trong 0.4.5.

## [0.4.2] — 2026-12-02
Bản phát hành đầu tiên trên GitHub (gồm toàn bộ tính năng 0.4.0; v0.4.0 và v0.4.1 là các lần build thử bị lỗi, không có bộ cài).

- **A-roll — dùng luôn HÌNH người nói** trong video tự quay: AI cắt khoảng lặng ở cả hình lẫn tiếng (luôn khớp miệng, kiểu auto-editor), zoom xen kẽ ở mỗi chỗ cắt cho đỡ giật hình, chèn B-roll minh hoạ đè lên đúng phân cảnh (luôn để thấy mặt ở đầu video; chỗ kịch bản ghi [FOOTAGE] luôn có B-roll), nhạc tự hạ khi người nói lên tiếng. Mỗi đoạn nói là một clip (hình + tiếng) trên track chính — sửa tay như CapCut. "Dựng lại phân cảnh" chỉ làm lại B-roll, giữ người nói.
- **Tách giọng từ VIDEO tự quay**: thêm video (hoặc file ghi âm) vào mục Voice → app tự nhận diện có giọng nói không, tách tiếng, lọc ồn bằng AI (RNNoise), cân âm lượng chuẩn, rút gọn khoảng lặng dài (ngưỡng tự thích ứng theo độ ồn của từng bản thu). Tuỳ chọn tách giọng khỏi nhạc nền bằng audio-separator/Demucs.
- **41 phông chữ tiếng Việt** đóng gói kèm app (Be Vietnam Pro, Montserrat, Anton, Playfair Display, Lora, Cormorant, Baloo 2, Dancing Script, Pacifico…), bộ chọn phông có xem trước, kiểu edit chọn phông riêng cho phụ đề/tiêu đề.
- **30 chuyển cảnh** (thêm 16: hình thoi, khung chữ nhật, tách đôi, kim đồng hồ, rèm, quét chéo, bàn cờ, thu nhỏ, xoay, lia nhanh, loé sáng, glitch) — xem trước động trong thư viện; kiểu edit có **bộ chuyển cảnh** để AI xen kẽ, không lặp liền.
- **14 hiệu ứng** (thêm 10: ấm, lạnh, hoài cổ, đen trắng gắt, hạt phim, viền điện ảnh, toả sáng, lệch màu RGB, băng VHS, rung máy) — kiểu edit có **hiệu ứng phủ cả video** AI tự thêm.
- 2 kiểu edit mới: **Vlog / Tự quay nói chuyện**, **Điện ảnh / Du lịch**; các kiểu cũ dùng phông, bộ chuyển cảnh, hiệu ứng mới.
- **Học kiểu edit** học thêm: bộ chuyển cảnh, phông phụ đề/tiêu đề, hiệu ứng phủ từ dự án bạn đã sửa.
- **Footage VIDEO AI tự động**: AI quyết định từng phân cảnh cần video (có chuyển động) hay ảnh; nguồn mới **Replicate** (Wan 2.2, Seedance, Kling, Veo) có giới hạn số clip mỗi lần dựng.
- **Tự cập nhật ứng dụng**: app tự kiểm tra bản mới khi mở (và 6 giờ/lần), tải ngầm, bấm "Khởi động lại để cập nhật" (hỏi lưu dự án trước). Mac chưa ký số: báo bản mới + nút tải bộ cài để cài đè.
- Mục "Cập nhật ứng dụng" trong Cài đặt: xem phiên bản, kiểm tra ngay, bật/tắt tự kiểm tra; menu "Kiểm tra cập nhật…".
- Phát hành tự động trên GitHub: đẩy tag `v*` → build macOS (Apple Silicon + Intel) và Windows → tạo Release.

## [0.3.0] — 2026-12-02
- AI thị giác mô tả media (Claude vision hoặc model local) để khớp hình theo nội dung.
- Chọn đoạn đẹp trong video dài (độ sáng, màu, chuyển động, tránh điểm cắt).
- Nhà cung cấp mới: FPT.AI TTS, ElevenLabs, Pixabay, ComfyUI.
- Dựng lại một phân cảnh bằng AI, giữ clip đã chỉnh tay.
- Học few-shot từ bản AI → bản đã sửa; từ điển sửa lỗi phụ đề.
- Beat-sync: dò nhịp nhạc, cắt theo beat.

## [0.2.0] — 2026-12-01
- Menu chuột phải trên clip, keyframe (vị trí, thu phóng, xoay, độ đục, âm lượng), chữ pop/đánh máy/karaoke.
- Chuyển cảnh quét, mở tròn, phóng vào, nhoè dần.
- Tự lưu bản khôi phục, hỏi trước khi đóng, tìm lại media bị thiếu.

## [0.1.0] — 2026-12-01
- Bản đầu tiên: timeline đa track kiểu CapCut, AI Director dựng video từ kịch bản + media + voice, kiểu edit, 16:9 & 9:16, xuất MP4.
