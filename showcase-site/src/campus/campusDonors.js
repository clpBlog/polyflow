// A stop represents one dedication. Its ids are selectable volumes in polyu-campus.json.
// Donor credits identify the benefactor; the stories distinguish family gifts and honorary names.
export const DONOR_CATEGORIES = [
  { id: "all", label: ["全部", "All"] },
  { id: "landmarks", label: ["标志地标", "Landmarks"] },
  { id: "wings", label: ["教学翼楼", "Teaching wings"] },
  { id: "halls", label: ["礼堂与学生活动", "Halls & student life"] }
];

const universityHistory = "https://www.polyu.edu.hk/cpa/PDF/PolyU_70th_Anniversary_Publication.pdf";
const tangFamily = "https://www.polyu.edu.hk/cpa/profile/03jan/pdf/head.pdf#page=3";
const jockeyClub = ["香港赛马会慈善信托基金", "The Hong Kong Jockey Club Charities Trust"];
const shaw = ["邵逸夫爵士 · 邵氏基金", "Sir Run Run Shaw · Shaw Foundation"];

export const DONOR_CARDS = [
  {
    id: "M", category: "landmarks", view: [-38, 22], accent: "#b83b2a", monogram: "LKS",
    building: ["李嘉诚楼", "Li Ka Shing Tower"],
    donor: ["李嘉诚先生 · 李嘉诚基金会", "Li Ka-shing · Li Ka Shing Foundation"],
    honorific: ["实业家、基金会创办人", "Industrialist and foundation founder"],
    tagline: ["循着红砖塔身抬头，就能找到校园的中心。", "Look up from the brick podium to find the heart of campus."],
    story: ["2001 年，理大把新落成的高楼命名为李嘉诚楼，答谢李嘉诚基金会对大学发展的支持。", "十八层塔楼里，课室、电脑实验室、学术办公室与大学中央行政部门共用同一屋檐。"],
    storyEn: ["In 2001 PolyU named its new tower in appreciation of the Li Ka Shing Foundation’s support.", "Its eighteen storeys bring classrooms and computer labs under the same roof as academic offices and the university’s central administration."],
    highlights: [["18 层主塔", "18 storeys"], ["教学与行政", "Teaching & administration"]],
    sources: ["https://www.lksf.org/institutions/the-hong-kong-polytechnic-university/?lang=hk", "https://www.polyu.edu.hk/ar/staff/publications/university-calendar/the-university/introduction/"]
  },
  {
    id: "L", category: "landmarks", view: [12, 38], accent: "#936336", monogram: "PYK",
    building: ["包玉刚图书馆", "Pao Yue-Kong Library"],
    donor: ["包玉刚爵士家族 · 包陪容、吴光正伉俪", "The Pao family · Bessie and Peter Woo"],
    honorific: ["航运家包玉刚爵士的女儿与女婿", "Daughter and son-in-law of shipping pioneer Sir Yue-kong Pao"],
    tagline: ["同一片红砖墙，守着几代人的书桌。", "Generations of readers have found a desk within these brick walls."],
    story: ["图书馆于 1976 年迁入红磡现址。1995 年，包陪容与吴光正伉俪捐资，图书馆以包陪容的父亲包玉刚爵士命名。", "到 2022 年，新增的六楼为读者打开了更多学习空间。"],
    storyEn: ["The library moved here in 1976. A gift from Bessie and Peter Woo led to its renaming in 1995 in memory of Bessie’s father, Sir Yue-kong Pao.", "A new sixth floor opened in 2022, giving readers more room to study."],
    highlights: [["1995 年命名", "Named in 1995"], ["主图书馆", "University library"]],
    sources: ["https://www.lib.polyu.edu.hk/about-us/about-library/history"]
  },
  {
    id: "V", category: "landmarks", view: [-42, 24], accent: "#547e89", monogram: "JC",
    building: ["赛马会创新楼", "Jockey Club Innovation Tower"], donor: jockeyClub,
    honorific: ["支持设计教育与社会创新", "Patron of design education and social innovation"],
    tagline: ["红砖之间，白色曲线围合出设计师的工作室。", "Between the brick wings, white ribbons wrap around the design studios."],
    story: ["赛马会慈善信托基金支持兴建这座塔楼，并资助成立赛马会社会创新设计院。", "这是扎哈·哈迪德在香港的首个永久建筑项目。设计学院的学生在楼内制作模型、布展和评图。"],
    storyEn: ["The Trust helped fund the tower and establish the Jockey Club Design Institute for Social Innovation.", "Zaha Hadid’s first permanent project in Hong Kong houses PolyU’s School of Design. Students make models, mount exhibitions and review work in its studios."],
    highlights: [["扎哈·哈迪德设计", "Zaha Hadid"], ["设计学院", "School of Design"]],
    sources: ["https://www.polyu.edu.hk/archive/media-releases/en/index_id_2705.html", "https://www.polyu.edu.hk/sd/school/jockey-club-innovation-tower/"]
  },
  {
    id: "Y", category: "landmarks", view: [70, 30], accent: "#916849", monogram: "LSK",
    building: ["李兆基楼", "Lee Shau Kee Building"],
    donor: ["李兆基博士 · 李兆基基金会", "Dr Lee Shau-kee · Lee Shau Kee Foundation"],
    honorific: ["恒基兆业创办人", "Founder of Henderson Land"],
    tagline: ["一间实验室，也可以是校园扩展的起点。", "A new wing of the campus made room for entire floors of laboratories."],
    story: ["2003 年，李兆基博士透过基金会捐助理大，捐款获政府配对。", "2006 年，以他命名的第七期教学楼揭幕。这里为课堂教学和实验研究增添了空间。"],
    storyEn: ["Dr Lee gave to PolyU through his foundation in 2003. The government matched the gift.", "In 2006 the university dedicated its new Phase Seven building to him. It brought additional classrooms and laboratories to Hung Hom."],
    highlights: [["第七期校舍", "Phase Seven"], ["教学实验室", "Teaching laboratories"]],
    sources: ["https://www.polyu.edu.hk/archive/media-releases/en/index_id_1525.html"]
  },
  {
    id: "W", category: "landmarks", view: [130, 48], accent: "#81624c", monogram: "HIK",
    building: ["何耀光楼", "Ho Iu Kwong Building"],
    donor: ["何耀光家族 · 何耀光慈善基金", "The Ho family · Ho Iu Kwong Charity Foundation"],
    honorific: ["福利集团创办人何耀光先生的家人", "Family of Ho Iu Kwong, founder of the Fook Lee Group"],
    tagline: ["从父亲参与建设的城市，走进子女支持的工场。", "From the city their father helped build to a place for learning a trade."],
    story: ["何耀光之子何世柱曾在理大前身工专求学。他与兄弟姊妹透过慈善基金延续父母对教育的支持。", "理大于 2014 年以何耀光命名 W 座。这座面向创新楼的建筑为工业与技术人才提供实训空间。"],
    storyEn: ["Ho Sai-chu studied at the Hong Kong Technical College. With his siblings he carried on his parents’ support for education through the family foundation.", "PolyU dedicated Block W to their father in 2014. Facing the Innovation Tower, it provides practical training for careers in industry and technology."],
    highlights: [["工业实训", "Industrial training"], ["2014 年命名", "Named in 2014"]],
    sources: ["https://www.polyu.edu.hk/archive/media-releases/en/index_id_6049.html"]
  },
  {
    id: "A", ids: ["A", "AG", "core-A"], category: "landmarks", view: [-72, 34], accent: "#884e47", monogram: "CSY",
    building: ["钟士元楼", "Chung Sze Yuen Building"],
    donor: ["钟士元爵士", "Sir Sze-yuen Chung"],
    honorific: ["香港理工学院创校校董会主席", "Founding Council Chairman of the Hong Kong Polytechnic"],
    tagline: ["从一份建校建议书，到一座以创校主席命名的大楼。", "A proposal for a polytechnic became a campus with its chairman’s name on the wall."],
    story: ["唐炳源逝世后，钟士元接任筹划委员会署理主席，于 1971 年向政府呈交设立理工学院的报告。", "他随后出任创校校董会主席。学校在 1989 年为这座大楼命名，表彰他对建校的贡献。"],
    storyEn: ["After Tang Ping-yuan’s death, Chung took over as acting chair of the planning committee. He submitted its proposal for a polytechnic in 1971.", "He then became the institution’s founding Council Chairman. In 1989 the Polytechnic named this building in recognition of his service."],
    highlights: [["创校校史", "Founding history"], ["A、AG 翼", "A and AG wings"]],
    sources: [universityHistory + "#page=55", "https://www.polyu.edu.hk/cpa/anniversary/gallery.htm"]
  },
  {
    id: "CF", category: "wings", view: [-24, 47], accent: "#90624e", monogram: "TPY",
    building: ["唐炳源楼", "Tang Ping Yuan Building"],
    donor: ["唐炳源博士 · 唐氏家族", "Dr Tang Ping-yuan · The Tang family"],
    honorific: ["香港理工学院筹划委员会首任主席", "First chairman of the Polytechnic Planning Committee"],
    tagline: ["在有校园之前，先要回答香港需要怎样的工科教育。", "Before there was a campus, there was a question about the education Hong Kong needed."],
    story: ["唐炳源于 1969 年主持筹划委员会，研究香港设立理工学院的方案。", "2002 年，理大为两翼举行命名礼。CF 翼记下唐炳源的名字，FG 翼则以他的夫人唐温金美命名。"],
    storyEn: ["In 1969 Tang Ping-yuan chaired the committee that examined how Hong Kong could establish a polytechnic.", "At a joint dedication in 2002, the CF wing took his name and the FG wing took that of his wife, Kinmay W. Tang."],
    highlights: [["1969 年筹建", "Planning began in 1969"], ["C 至 F 翼", "C–F wing"]],
    sources: [tangFamily, "https://www.polyu.edu.hk/archive/media-releases/tc/index_id_2279.html"]
  },
  {
    id: "FG", category: "wings", view: [-50, 41], accent: "#8a5362", monogram: "KWT",
    building: ["唐温金美楼", "Kinmay W. Tang Building"],
    donor: ["唐温金美女士 · 唐骥千博士及家族", "Kinmay W. Tang · Dr Jack Tang and family"],
    honorific: ["参与理大创校与发展的唐氏家族", "A family involved in the Polytechnic’s founding"],
    tagline: ["沿教学翼多走一段，夫妻二人的名字就连了起来。", "A walk between two wings links the names of a husband and wife."],
    story: ["唐温金美是唐炳源的夫人，也是唐骥千的母亲。一家三代与理大一直保持联系。", "唐骥千与儿子唐裕年在 2002 年出席揭幕礼。唐温金美的名字从此写在 F、G 两个圆形核心筒之间。"],
    storyEn: ["Kinmay W. Tang was the wife of Tang Ping-yuan and mother of Jack Tang. Three generations of their family supported the Polytechnic.", "Jack and his son attended the 2002 dedication. Kinmay’s name marks the teaching wing between Cores F and G."],
    highlights: [["母亲的名字", "Named for Kinmay"], ["F 至 G 翼", "F–G wing"]],
    sources: [tangFamily]
  },
  {
    id: "BC", category: "wings", view: [-90, 44], accent: "#96675c", monogram: "SLF",
    building: ["正爱慈善基金楼", "Seal of Love Foundation Building"],
    donor: ["正爱慈善基金会", "Seal of Love Charitable Foundation"],
    honorific: ["支持理大健康学科教学与研究", "Supporter of health sciences education and research"],
    tagline: ["两座核心筒之间，红砖墙上多了「正爱」两字。", "Between two brick cores, a foundation’s name records a gift to health education."],
    story: ["理大在 2023 年为正爱慈善基金楼举行命名典礼，答谢基金会长期支持大学。", "基金会的捐赠用于健康学科的教研，惠及学习照护病人及改善社区健康的学生。"],
    storyEn: ["PolyU dedicated this wing to the Seal of Love Foundation in 2023 in recognition of its longstanding support.", "The foundation’s gift supports health sciences teaching and research, including the education of students who will care for patients and communities."],
    highlights: [["健康学科", "Health sciences"], ["2023 年命名", "Named in 2023"]],
    sources: ["https://www.polyu.edu.hk/sc/media/media-releases/2023/1215_polyu-seal-of-love-foundation-building-naming-ceremony/"]
  },
  {
    id: "CD", category: "wings", view: [-112, 40], accent: "#796747", monogram: "CMA",
    building: ["香港中华厂商联合会楼", "CMA Building"],
    donor: ["香港中华厂商联合会", "The Chinese Manufacturers’ Association of Hong Kong"],
    honorific: ["支持香港工业教育的业界团体", "Manufacturers’ association and partner in technical education"],
    tagline: ["工业界与红磡校园的交情，比这块楼牌更早。", "The manufacturers’ connection to Hung Hom predates the name on this wing."],
    story: ["上世纪五十年代，厂商会协助香港工业专门学院在红磡建设校舍，理大的校园由此扎根。", "2014 年的命名再续这段关系。厂商会的支持也让学生有更多参与服务学习的机会。"],
    storyEn: ["In the 1950s the CMA helped the Hong Kong Technical College build its Hung Hom campus, where PolyU stands today.", "The 2014 dedication renewed that link. The association also supported service-learning opportunities for students."],
    highlights: [["工专红磡校舍", "Technical College origins"], ["服务学习", "Service-learning"]],
    sources: ["https://www.polyu.edu.hk/giving/your-impact/thanks-to-supporters/2014/0225-polyu-holds-cma-building-naming-ceremony/"]
  },
  {
    id: "DE", category: "wings", view: [4, 42], accent: "#977351", monogram: "LCW",
    building: ["吕志和楼", "Lui Che Woo Building"], donor: ["吕志和博士", "Dr Lui Che-woo"],
    honorific: ["嘉华集团创办人", "Founder of K. Wah Group"],
    tagline: ["酒店业的经验，在红磡找到一间课堂。", "A hotelier’s experience finds a place in the classroom."],
    story: ["吕志和支持理大的酒店及旅游教育，包括设立供师生查阅业界资料的资源中心。", "2008 年，理大以他的名字为 DE 教学翼命名，表彰他对大学发展的长期支持。"],
    storyEn: ["Lui supported hospitality education at PolyU, including a resource centre where students and teachers could consult industry material.", "In 2008 PolyU dedicated its DE teaching wing to him in recognition of his longstanding support."],
    highlights: [["酒店及旅游教育", "Hospitality education"], ["D 至 E 翼", "D–E wing"]],
    sources: ["https://www.polyu.edu.hk/cpa/AnnReport/ar0809/pdf/2008-09_AnnualReport_full.pdf", "https://www.kwah.com/files/Media/News/pdf/Issue%252043.pdf#page=12"]
  },
  {
    id: "EF", category: "wings", view: [14, 47], accent: "#976053", monogram: "CSW",
    building: ["陈瑞槐楼", "Chan Sui Wai Building"],
    donor: ["陈瑞球博士家族 · 陈氏家族慈善信托", "Dr Chan Sui-kau’s family · Chan’s Family Charity Trust"],
    honorific: ["纪念陈瑞球博士的兄长陈瑞槐先生", "In memory of Chan Sui-kau’s elder brother"],
    tagline: ["来往 E 翼与 F 翼之间，经过的是一个哥哥的名字。", "Between Cores E and F, a younger brother’s tribute."],
    story: ["理大于 2002 年以陈瑞槐先生命名这座教学翼，纪念陈瑞球博士的已故兄长。", "陈氏家族透过慈善信托捐助大学。陈瑞球创办长江制衣，又曾任理大顾问委员会创会委员。"],
    storyEn: ["In 2002 PolyU named this teaching wing in memory of Chan Sui-wai, elder brother of Dr Chan Sui-kau.", "The family gave through its charitable trust. Chan Sui-kau founded Yangtzekiang Garment and was a founding member of the university’s Court."],
    highlights: [["家族纪念", "A family tribute"], ["E 至 F 翼", "E–F wing"]],
    sources: ["https://www.polyu.edu.hk/archive/media-releases/en/index_id_1250.html", "https://www.polyu.edu.hk/archive/media-releases/sc/index_id_2173.html"]
  },
  {
    id: "FJ", category: "wings", view: [40, 45], accent: "#a36d42", monogram: "CTH",
    building: ["陈大河楼", "Chan Tai Ho Building"], donor: ["陈大河先生", "Mr Chan Tai-ho"],
    honorific: ["彩星集团创办人", "Founder of Playmates Group"],
    tagline: ["一位玩具制造商，把目光投向下一代的教育。", "A toy manufacturer’s gift looked to the next generation."],
    story: ["2002 年，彩星集团创办人陈大河在理大亲自递交捐款。校方以他的名字命名 FJ 教学翼。", "这项支持涵盖学生全人教育、持续教育，以及大学为工商业界提供的专业服务。"],
    storyEn: ["Playmates founder Chan Tai-ho presented his gift at the 2002 ceremony when PolyU named this teaching wing after him.", "His donation supported students’ all-round education, continuing education and the university’s professional services for industry."],
    highlights: [["玩具制造业", "Toy manufacturing"], ["F 至 J 翼", "F–J wing"]],
    sources: ["https://www.polyu.edu.hk/cpa/profile/02apr/Profile2.pdf#page=1"]
  },
  {
    id: "HJ", category: "wings", view: [-8, 39], accent: "#865c55", monogram: "SH",
    building: ["何鸿燊楼", "Stanley Ho Building"], donor: ["何鸿燊博士", "Dr Stanley Ho"],
    honorific: ["信德集团主席、理大顾问委员会创会委员", "Shun Tak chairman and founding member of the PolyU Court"],
    tagline: ["从 H 到 J，日常的上课路线记下了对终身学习的支持。", "A familiar route to class records a gift for lifelong learning."],
    story: ["2001 年，何鸿燊伉俪在校园为这座教学翼揭幕，校方以楼名答谢何博士的捐助。", "何博士在典礼上谈及自己对终身学习的期望。捐款也支持大学发展持续教育。"],
    storyEn: ["Stanley Ho and his wife unveiled the plaque in 2001. PolyU named the wing in appreciation of his gift.", "At the ceremony he spoke of his hopes for graduates as lifelong learners. Continuing education was among the activities his gift supported."],
    highlights: [["持续教育", "Continuing education"], ["H 至 J 翼", "H–J wing"]],
    sources: ["https://www.polyu.edu.hk/cpa/profile/01may/pdf/part2.pdf#page=3"]
  },
  {
    id: "P", category: "wings", view: [50, 37], accent: "#915e69", monogram: "ACL",
    building: ["陈丽玲楼", "Anita Chan Lai Ling Building"],
    donor: ["陈丽玲博士家族", "The family of Dr Anita Chan Lai-ling"],
    honorific: ["纪念陈氏教育机构创办人", "In memory of the founder of Chan’s Educational Organization"],
    tagline: ["一位办学者的名字，留在学生每天经过的门口。", "An educator’s name greets students at the entrance."],
    story: ["陈丽玲创办陈氏教育机构，提倡兼顾德、智、体、群、美的教育，也长期参与香港公益事务。", "2008 年，理大在她的家人见证下为 P 座揭幕。家族捐款支持大学教学与创新科研。"],
    storyEn: ["Anita Chan founded an education organisation that nurtured pupils’ character, intellect, health, social skills and appreciation of beauty.", "Her family attended the dedication in 2008. Their gift supported teaching and innovative research at PolyU."],
    highlights: [["全人教育", "Whole-person education"], ["2008 年命名", "Named in 2008"]],
    sources: ["https://www.polyu.edu.hk/archive/media-releases/en/index_id_1000.html"]
  },
  {
    id: "PQ", category: "wings", view: [49, 40], accent: "#776c44", monogram: "MMW",
    building: ["蒙民伟楼", "Mong Man Wai Building"],
    donor: ["蒙民伟博士 · 信兴教育及慈善基金", "Dr William Mong · Shun Hing Education and Charity Fund"],
    honorific: ["信兴集团创办人", "Founder of Shun Hing Group"],
    tagline: ["走过 P、Q 两座圆形楼梯塔，就是蒙民伟楼。", "Two round cores bookend the teaching wing that bears William Mong’s name."],
    story: ["蒙民伟创办信兴集团，透过信兴教育及慈善基金支持大学教育。1995 年 5 月，他亲自为蒙民伟楼揭幕。", "理大计算学系在前一年已从旧主楼迁入。新的教学翼把计算机科学带进了 P、Q 两个核心筒之间的课室。"],
    storyEn: ["William Mong founded Shun Hing Group and supported universities through its education fund. In May 1995 he opened the PolyU building bearing his name.", "The Department of Computing had moved in from the old Main Building the previous year. Its students now had classrooms between Cores P and Q."],
    highlights: [["计算学系迁入", "Home for computing"], ["1995 年揭幕", "Opened in 1995"]],
    sources: ["https://dc.lib.polyu.edu.hk/pwork/mk61rm78z", "https://40.comp.polyu.edu.hk/milestones/", "https://www.shunhinggroup.com/en/corporate-social-responsibility/education"]
  },
  {
    id: "QR", category: "wings", view: [30, 48], accent: "#8b5146", monogram: "CKY",
    building: ["蔡继有楼", "Choi Kai Yau Building"],
    donor: ["蔡继有、蔡冠深父子 · 新华科技教育基金会", "Choi Kai-yau and Jonathan Choi · Sun Wah Hi-Tech Education Foundation"],
    honorific: ["新华集团两代企业家", "Two generations of the Sun Wah Group"],
    tagline: ["一个从海产贸易起家的家庭，把下一笔投资放在教育。", "A family business that began in seafood also invested in education."],
    story: ["蔡继有创办新华集团。儿子蔡冠深透过新华科技教育基金会支持理大，父子于 2004 年一同出席命名礼。", "楼宇是当年专业教育综合大楼的一部分，为在职人士及持续进修学生提供课室。"],
    storyEn: ["Choi Kai-yau founded Sun Wah Group. His son Jonathan gave through its education foundation, and both attended the 2004 dedication.", "This wing formed part of the Professional Complex, providing classrooms for executives and continuing education students."],
    highlights: [["在职进修", "Continuing education"], ["Q 至 R 翼", "Q–R wing"]],
    sources: ["https://www.polyu.edu.hk/archive/media-releases/en/index_id_321.html"]
  },
  {
    id: "R", category: "wings", view: [89, 35], accent: "#956574", monogram: "SC",
    building: ["陈鲍雪莹楼", "Shirley Chan Building"],
    donor: ["陈炜文、陈鲍雪莹伉俪", "Raymond and Shirley Chan"],
    honorific: ["万威国际共同创办人", "Co-founders of IDT International"],
    tagline: ["夫妻一同创业，也一同支持年轻人的大学生活。", "Partners in business and in a gift to the next generation of students."],
    story: ["理大电子工程校友陈炜文与妻子陈鲍雪莹共同捐助大学发展基金及学生发展基金。", "校方以陈鲍雪莹的名字命名专业教育综合大楼的一翼。她是万威国际共同创办人，负责集团市场推广与行政。"],
    storyEn: ["Electronic engineering alumnus Raymond Chan and his wife Shirley gave jointly to the university and student development funds.", "PolyU named a wing of its Professional Complex for Shirley. A co-founder of IDT International, she led its marketing and administration."],
    highlights: [["校友伉俪", "Alumnus and spouse"], ["学生发展基金", "Student Development Fund"]],
    sources: ["https://www.polyu.edu.hk/cpa/profile/03may/pdf/head.pdf#page=4"]
  },
  {
    id: "QT", category: "wings", view: [81, 42], accent: "#7f6550", monogram: "CYC",
    building: ["周亦卿楼", "Chow Yei Ching Building"], donor: ["周亦卿博士 · 其士文教基金会", "Dr Chow Yei-ching · Chevalier Culture and Education Foundation"],
    honorific: ["其士集团创办人、理大前校董", "Founder of Chevalier Group and former PolyU Council member"],
    tagline: ["学生循 Q、T 两个字母找课室，也会遇见周亦卿的名字。", "On the way to a QT classroom, students pass the name of a former Council member."],
    story: ["周亦卿创办其士集团，曾任理大校董。校方年报亦记下他透过其士文教基金会给予大学的支持。", "Q、T 两个核心筒之间的教学翼以他命名。学生走到 QT308，就能找到学生事务处的服务柜台。"],
    storyEn: ["Chow Yei-ching founded Chevalier Group and served on PolyU’s Council. The university also records his support through the Chevalier Culture and Education Foundation.", "His name marks the wing between Cores Q and T. Students can find the Student Affairs Office counter in room QT308."],
    highlights: [["学生事务处", "Student Affairs Office"], ["Q 至 T 翼", "Q–T wing"]],
    sources: ["https://www.polyu.edu.hk/ppoffice/web/council/council-meeting-attendance/18-38th-meeting/", "https://www.polyu.edu.hk/cpa/AnnReport/ar0304/pdf/11f.pdf#page=7", "https://www.polyu.edu.hk/en/sao/about-sao/contact-us/"]
  },
  {
    id: "ST", category: "wings", view: [99, 42], accent: "#84774d", monogram: "NWH",
    building: ["伍永康楼", "Ng Wing Hong Building"], donor: ["伍永康博士", "Dr Ng Wing-hong"],
    honorific: ["理大前身香港官立高级工业学院首届毕业生", "One of the first graduates of the Government Trade School"],
    tagline: ["这座楼的主人公，是同学们口中的「大师兄」。", "Generations of students knew him as their elder schoolmate."],
    story: ["伍永康在理大前身修读建筑，毕业后投身建筑业，还曾回校教夜课。校友亲切地称他为「大师兄」。", "理大于 2008 年以他的名字命名 ST 教学楼，答谢这位首届毕业生多年来对母校的支持。"],
    storyEn: ["Ng studied building at PolyU’s predecessor, went into construction and returned to teach evening classes.", "In 2008 PolyU named its ST teaching wing for this member of the first graduating class, in recognition of a lifetime of support."],
    highlights: [["首届校友", "First graduating class"], ["建筑教育", "Building education"]],
    sources: ["https://www.polyu.edu.hk/cpa/80anniversary/zh-hant/people/article_detail/68/", "https://www.polyu.edu.hk/giving/your-impact/thanks-to-supporters/2013/1203-laboratory-named-after-devoted-alumnus-dr-ng-wing-hong/"]
  },
  {
    id: "TU", category: "wings", view: [120, 39], accent: "#897150", monogram: "YKC",
    building: ["叶杰全楼", "Yip Kit Chuen Building"], donor: ["叶杰全博士", "Dr Yip Kit-chuen"],
    honorific: ["香港家用电器制造业先驱", "Pioneer in household electrical appliances"],
    tagline: ["家电制造商的名字，写在教学翼的墙上。", "A household appliance maker’s name on a teaching wing."],
    story: ["叶杰全于 1963 年创办电器制造企业，从设计和生产家用电器做起。", "2008 年，理大为这座教学楼举行命名典礼，感谢他支持大学发展与专业人才培养。"],
    storyEn: ["Yip founded an electrical appliance company in 1963, building a business that designed and manufactured household products.", "PolyU dedicated this wing to him in 2008 in appreciation of his support for the university and for professional education."],
    highlights: [["电器制造", "Electrical manufacturing"], ["T 至 U 翼", "T–U wing"]],
    sources: ["https://www.polyu.edu.hk/archive/media-releases/en/index_id_991.html"]
  },
  {
    id: "U", category: "wings", view: [128, 31], accent: "#597477", monogram: "RL",
    building: ["汇信楼", "Realink Building"], donor: ["汇信集团 · 丘华有先生", "Realink Group · Mr Yau Wah-yau"],
    honorific: ["电子工程校友、汇信集团创办人", "Electronic engineering alumnus and founder of Realink Group"],
    tagline: ["从红磡的一张课桌出发，再以校友的身份回来。", "From a student’s desk in Hung Hom to a gift to his alma mater."],
    story: ["丘华有于 1983 年修毕电子工程课程，后来创办汇信集团。", "2010 年，理大把 U 座命名为汇信楼，答谢集团支持母校的长远发展。"],
    storyEn: ["Yau Wah-yau graduated in electronic engineering in 1983 and went on to found Realink Group.", "In 2010 PolyU named Block U for Realink in recognition of the group’s gift towards the university’s long-term development."],
    highlights: [["校友创办企业", "Alumni enterprise"], ["2010 年命名", "Named in 2010"]],
    sources: ["https://www.polyu.edu.hk/cpa/Excel%40PolyU/2010/03/highlight.html", "https://www.iex.hk/schi/realink_care.html"]
  },
  {
    id: "VA", category: "halls", view: [-76, 34], accent: "#97734f", monogram: "RRS",
    building: ["邵逸夫楼", "Shaw Amenities Building"], donor: shaw,
    honorific: ["电影人、教育慈善家", "Filmmaker and education philanthropist"],
    tagline: ["下课后，平台又成了与朋友相约的地方。", "After class, the podium becomes a place to meet."],
    story: ["员生中心于 1978 年启用。1986 年，学校为答谢邵氏基金捐助，以邵逸夫爵士命名楼内的学生活动与体育设施。", "今天走过 VA 平台，依然可以在绿植与座椅之间找到一处聚脚点。"],
    storyEn: ["The amenities complex opened in 1978. In 1986 the Polytechnic named its amenities and sports facilities for Sir Run Run Shaw in recognition of the Shaw Foundation’s gift.", "The VA podium remains a meeting place, with planting and seating for students between classes."],
    highlights: [["1986 年命名", "Named in 1986"], ["学生活动平台", "Student podium"]],
    sources: [universityHistory + "#page=55", "https://www.polyu.edu.hk/ar/staff/publications/university-calendar/the-university/introduction/"]
  },
  {
    id: "VS", category: "halls", view: [-113, 37], accent: "#617b70", monogram: "RRS",
    building: ["邵逸夫体育馆", "Shaw Sports Complex"], donor: shaw,
    honorific: ["支持学生康体设施的教育慈善家", "Benefactor of student amenities and sport"],
    tagline: ["在篮球落地和球鞋转向的声音里，校园换了节奏。", "The bounce of a basketball sets a different pace on campus."],
    story: ["邵氏基金捐助理工学院发展。学校在 1986 年以邵逸夫爵士的名字为体育馆命名。", "同一片室内球场可以安排篮球、排球或羽毛球。学生在这里训练，也在课后来一场友赛。"],
    storyEn: ["The Shaw Foundation made a gift to the Polytechnic. In 1986 the institution named the sports facilities in honour of Sir Run Run Shaw.", "The main indoor hall can be set up for basketball, volleyball or badminton, making room for practice and play after class."],
    highlights: [["室内球场", "Indoor courts"], ["学生体育", "Student sport"]],
    sources: [universityHistory + "#page=55", "https://www.polyu.edu.hk/sao/counselling-and-wellness-section/sports-facilities/sports-facilities-and-opening-hours/"]
  },
  {
    id: "fong-shu-chuen-hall", code: "FSH", category: "halls", view: [-93, 46], accent: "#8c7357", monogram: "FSC",
    building: ["方树泉堂", "Fong Shu Chuen Hall"],
    donor: ["方树泉先生 · 方树福堂基金", "Mr Fong Shu-chuen · Fong Shu Fook Tong Foundation"],
    honorific: ["方树泉与儿子方润华共同创办基金", "A foundation established by father and son"],
    tagline: ["两代人共同创立的基金，留下了一片可以舒展身手的球场。", "A foundation established by father and son helped give students room to play."],
    story: ["1977 年，方树泉与儿子方润华共同创办方树福堂基金。基金的捐赠记录把方树泉堂的建设列在 1983 年。", "这座以父亲命名的场馆位于校园体育设施内，供学生练习篮球和排球。"],
    storyEn: ["Fong Shu-chuen and his son Fong Yun-wah founded their charity in 1977. Its records list support for the construction of this hall in 1983.", "Named for the father, the hall is part of the campus sports facilities and provides space for basketball and volleyball."],
    highlights: [["父子创办基金", "Father and son"], ["篮球与排球", "Basketball & volleyball"]],
    sources: ["https://www.fsft.com.hk/wp-content/uploads/2024/05/6Hong-Kong-Tertiary-Education_EN.pdf#page=1", "https://www.polyu.edu.hk/sao/counselling-and-wellness-section/sports-facilities/sports-facilities-and-opening-hours/"]
  },
  {
    id: "cheung-on-tak-lecture-theatre", code: "TU201", category: "halls", view: [137, 45], accent: "#82705b", monogram: "COT",
    building: ["张安德演讲厅", "Cheung On Tak Lecture Theatre"],
    donor: ["张安德先生 · 张安德慈善基金", "Mr Cheung On-tak · Cheung On Tak Charity Foundation"],
    honorific: ["香港实业家、奖助学金支持者", "Hong Kong industrialist and supporter of student awards"],
    tagline: ["按课表找到 TU201，门外便是张安德的名字。", "A timetable says TU201. The name over the door is Cheung On Tak."],
    story: ["张安德从事五金塑胶业，后创立慈善基金。理大在 1998 年的校刊中致谢基金对学生奖助学金的支持。", "演讲厅位于叶杰全楼平台层。学生在课表上读到的 TU201，正是这间讲堂。"],
    storyEn: ["Cheung worked in hardware and plastics before establishing his foundation. In 1998 PolyU acknowledged its support for student scholarships and bursaries.", "The theatre is on the podium of the Yip Kit Chuen Building. Students know it by the room number TU201."],
    highlights: [["TU201 讲堂", "Lecture theatre TU201"], ["学生奖助学金", "Student awards"]],
    sources: ["https://www.polyu.edu.hk/campus-map/?lang=en_US&locid=5bcd3715520471ab6eaf5870", "https://www.polyu.edu.hk/cpa/profile/98winter/win98_7.pdf#page=3", "https://endowed-professorships.hkbu.edu.hk/en/our-supporters/cheung-on-tak-charity-foundation.html"]
  },
  {
    id: "jockey-club-auditorium", code: "JCA", category: "halls", view: [-105, 39], accent: "#9d5757", monogram: "JC",
    building: ["赛马会综艺馆", "Jockey Club Auditorium"], donor: jockeyClub,
    honorific: ["支持校园文化与表演艺术", "Supporter of campus culture and the performing arts"],
    tagline: ["从池座到楼座，一千多人可以同时等候开幕。", "Across the stalls and balcony, more than a thousand people can await the curtain."],
    story: ["赛马会慈善信托基金资助兴建综艺馆。场馆于 2000 年启用，将正式的表演舞台带进校园。", "观众席分为池座和楼座，共可容纳 1,084 人。大学典礼与文化演出在此共享舞台。"],
    storyEn: ["The Jockey Club Charities Trust supported construction of the auditorium. It opened in 2000, giving the campus a purpose-built performance venue.", "Its stalls and balcony seat up to 1,084 people for university ceremonies and cultural events."],
    highlights: [["1,084 席", "1,084 seats"], ["校园舞台", "Campus stage"]],
    sources: ["https://www.polyu.edu.hk/cpeo/jca/", "https://www.polyu.edu.hk/cpa/profile/99spring/spr99_2.pdf#page=1"]
  },
  {
    id: "wong-man-and-tang-kit-wah-global-student-hub", code: "GSH", category: "halls", view: [83, 43], accent: "#827080", monogram: "WM",
    building: ["黄民邓洁华伉俪环球学生荟", "Wong Man and Tang Kit Wah Global Student Hub"],
    donor: ["黄勤先生及家人", "Mr King Wong and family"],
    honorific: ["纪念父母黄民先生、邓洁华女士", "In memory of Wong Man and Tang Kit Wah"],
    tagline: ["用父母的名字，为来自各地的学生留一处相遇的地方。", "A place to meet, named for the parents of the family who supported it."],
    story: ["2023 年，黄勤与弟弟及家人一同为环球学生荟揭幕，以父母黄民、邓洁华的名字纪念二人对家庭和社会的贡献。", "学生在这里举办文化之夜，分享家乡的食物、音乐与习俗。"],
    storyEn: ["In 2023 King Wong, his brother and their family unveiled the hub’s new name in tribute to their late parents, Wong Man and Tang Kit Wah.", "Students gather here for cultural nights, sharing food, music and traditions from home."],
    highlights: [["跨文化交流", "Cultural exchange"], ["2023 年命名", "Named in 2023"]],
    sources: ["https://www.polyu.edu.hk/sao/news-and-events/news-and-achievements/2023/polyu-wong-man-and-tang-kit-wah-global-student-hub-naming-ceremony/", "https://www.polyu.edu.hk/publications/pulse-polyu/issue/202310/spotlight-on/wong-man-and-tang-kit-wah-global-student-hub-naming-ceremony"]
  }
].map(card => ({ code: card.id, ids: [card.id], ...card }));

const cardsById = new Map();
for (const card of DONOR_CARDS) {
  for (const id of card.ids) cardsById.set(id.toLowerCase(), card);
}

/** Look up a picked campus volume, including the three volumes of the Chung Sze Yuen Building. */
export function donorForBuilding(id) {
  return typeof id === "string" ? cardsById.get(id.trim().toLowerCase()) ?? null : null;
}
