// 内置摇滚乐队多轨示例曲谱（AlphaTex 1.9 语法，含反复记号、吉他闷音/击弦/滑音、四弦贝斯与架子鼓）
export const DEMO_ROCK_SCORE_TEX = `
\\title ("Midnight Riff (Demo)")
\\artist ("Score2Video Band")
\\tempo (136)

\\track ("Lead Guitar" "Gtr 1")
\\instrument (30)
\\staff {score tabs}
\\ro 0.6{pm}.8 0.6{pm}.8 3.6{h}.8 5.6.8 3.6{pm}.8 0.6{pm}.8 5.5.8 3.5.8 |
0.6{pm}.8 0.6{pm}.8 7.5{sl}.8 9.5.8 7.5.8 5.5.8 3.5.4 |
\\rc 2 0.6{pm}.8 0.6{pm}.8 3.6.8 5.6.8 7.5.8 5.5.8 3.5.4 |
5.5.4 7.5.4 8.5.4 7.5.4 |
0.6.2 3.6.4 5.6.4 |
0.6.1

\\track ("Electric Bass" "Bass")
\\staff {score tabs}
\\instrument (33)
\\tuning (E2 A1 D2 G1)
\\ro 0.4.8 0.4.8 3.4.8 5.4.8 3.4.8 0.4.8 5.3.8 3.3.8 |
0.4.8 0.4.8 7.3.8 9.3.8 7.3.8 5.3.8 3.3.4 |
\\rc 2 0.4.8 0.4.8 3.4.8 5.4.8 7.3.8 5.3.8 3.3.4 |
5.3.4 7.3.4 8.3.4 7.3.4 |
0.4.2 3.4.4 5.4.4 |
0.4.1

\\track ("Drums" "Drums")
\\staff {score}
\\instrument (0)
\\instrument (percussion)
\\articulation defaults
\\ro (crashhighhit kickhit).8 snarehit.8 kickhit.8 hihatclosed.8 kickhit.8 kickhit.8 snarehit.8 hihatclosed.8 |
(hihatclosed kickhit).8 hihatclosed.8 snarehit.8 hihatclosed.8 (hihatclosed kickhit).8 hihatclosed.8 snarehit.8 hihatclosed.8 |
\\rc 2 (hihatclosed kickhit).8 hihatclosed.8 snarehit.8 hihatclosed.8 (hihatclosed kickhit).8 hihatclosed.8 snarehit.4 |
(hihatopen kickhit).4 snarehit.4 kickhit.4 snarehit.4 |
(crashhighhit kickhit).2 snarehit.4 snarehit.4 |
(crashhighhit kickhit).1
`;
