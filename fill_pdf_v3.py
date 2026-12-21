from pdfrw import PdfReader, PdfWriter

pdf1_path = "提出資料①今日やること宣言_入力できる版.pdf"
pdf2_path = "提出資料②中間面談の記録と1月にやる変更リスト_入力できる版.pdf"

# 提出資料①の記入内容
form_data_1 = {
    "name": "龍希",
    "s01": "カー名刺",
    "s02": "車のカスタマイズ情報を共有するアプリケーション。ユーザーが乗っている車の情報を登録し、QRコードで紹介できる。",
    "s03": "全部見た",
    "s04": "みかん箱のナビゲーション制限と価格表示の確認",
    "s05": "待ち時間に動かす画面は、みかん箱のプロフィール表示機能",
    "s06": "index.html、share.html、server.js",
    "s07": "全部見た",
    "s08": "特大な機能追加は冬休みにやることとして計画",
    "s09": "今月の終りに込んで、動いた",
    "s10": "1/16はQRナビゲーション制限"
}

# 提出資料②の記入内容
form_data_2 = {
    "name": "龍希",
    "order": "1",
    "c1": "o",
    "c2": "o",
    "c3": "o",
    "c4": "o",
    "c5": "o",
    "o1a": "プロフィール画面にみかん箱のように情報が整理されて表示される必要がある",
    "o1b": "やる",
    "o2a": "スマートフォンでの表示を最適化する必要がある",
    "o2b": "考える",
    "o3a": "QRコード読み込み後は、そのプロフィール画面のみを表示し、ナビゲーション制限を追加する",
    "o3b": "やる",
    "o4a": "パーツの検索機能があると、ユーザーが情報を探しやすくなる",
    "o4b": "考える",
    "o5a": "今後の機能拡張として、画像アップロード機能も検討する価値がある",
    "o5b": "考える",
    "shown": "登録と一覧は見せた。読み込みはスクショで見せた",
    "nope": "パーツの記録がまだ分からない",
    "j1a": "QRコード読み込み後のナビゲーション制限",
    "j1b": "o1aからの意見を受けて、ナビゲーション制限を実装する",
    "j1c": "o",
    "j1d": "大",
    "j2a": "パーツ情報検索機能",
    "j2b": "ユーザーが必要なパーツ情報をすぐ検索できるように",
    "j2c": "o",
    "j2d": "大",
    "j3a": "モバイル対応の最適化",
    "j3b": "o2aの意見を反映し、スマートフォン表示を改善",
    "j3c": "o",
    "j3d": "大",
    "j4a": "プロフィール画像アップロード機能",
    "j4b": "ユーザーが独自の画像をアップロードできる仕組み",
    "j4c": "o",
    "j4d": "大",
    "j5a": "パーツカテゴリーの整理",
    "j5b": "情報表示の見易さを向上させる",
    "j5c": "o",
    "j5d": "大",
    "goal": "QRコードで読み込んだプロフィール画面（カスタマイズ情報が整理されて表示される）",
    "first": "QR読み込み後のナビゲーション制限機能の実装",
    "f1": "QRナビゲーション制限の実装を開始",
    "f2": "パーツ検索機能の設計",
    "f3": "モバイル表示の確認",
    "f4": "画像アップロード機能の検討",
    "f5": "パーツカテゴリー情報の整理"
}

def fill_pdf_pdfrw(input_path, output_path, data):
    """pdfrwを使用してPDFフォームに記入"""
    template = PdfReader(input_path)
    
    for page in template.pages:
        annotations = page.get('/Annots')
        if annotations is None:
            continue
        for annotation in annotations:
            obj = annotation.getObject()
            if obj['/Subtype'] == '/Widget':
                if obj['/T']:
                    field_name = obj['/T'][1:-1]  # Quote marks削除
                    if field_name in data:
                        obj.update(
                            AP='',
                            AS=data[field_name],
                            V=f'({data[field_name]})'
                        )
    
    PdfWriter().write(output_path, template)
    print(f"記入完了: {output_path}")

# PDFに記入
fill_pdf_pdfrw(pdf1_path, "提出資料①今日やること宣言_記入済み.pdf", form_data_1)
fill_pdf_pdfrw(pdf2_path, "提出資料②中間面談の記録と1月にやる変更リスト_記入済み.pdf", form_data_2)

print("\n両PDFの記入が完了しました。")
