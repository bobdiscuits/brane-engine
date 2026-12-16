//! Deterministic force layout for a bounded neighbourhood of the selected note.
use super::*;
impl Vault {
    pub fn graph(&self, root: usize, local: bool) -> serde_json::Value {
        let limit = if local { 9 } else { 96 };
        let mut ids = vec![root];
        let mut visited = BTreeSet::from([root]);
        let mut cursor = 0;
        while cursor < ids.len() && ids.len() < limit {
            let id = ids[cursor];
            cursor += 1;
            let forward = self
                .links(id)
                .iter()
                .filter_map(|l| match l.matches.as_slice() {
                    [k] => Some(*k),
                    _ => None,
                });
            for k in forward.chain(self.incoming[id].iter().map(|p| p.0)) {
                if visited.insert(k) {
                    ids.push(k)
                }
                if ids.len() >= limit {
                    break;
                }
            }
            if local {
                break;
            }
        }
        if !local {
            for i in 0..self.files.len() {
                if ids.len() >= limit {
                    break;
                }
                if visited.insert(i) {
                    ids.push(i)
                }
            }
        }
        let idx: HashMap<_, _> = ids.iter().enumerate().map(|(n, &i)| (i, n)).collect();
        let mut edges = BTreeSet::new();
        for (n, &i) in ids.iter().enumerate() {
            for l in self.links(i) {
                if let [k] = l.matches.as_slice() {
                    if let Some(&m) = idx.get(k) {
                        if m != n {
                            edges.insert((n.min(m), n.max(m)));
                        }
                    }
                }
            }
        }
        let n = ids.len();
        let mut xy: Vec<_> = (0..n)
            .map(|i| {
                if i == 0 {
                    return (0., 0.);
                }
                let a = (i - 1) as f64 * std::f64::consts::TAU / (n - 1) as f64 - 0.50;
                let r = if local {
                    0.73
                } else {
                    0.55 + (i % 3) as f64 * 0.15
                };
                (a.cos() * r, a.sin() * r)
            })
            .collect();
        if !local {
            let k = 1.45 / (n as f64).sqrt();
            for step in 0..110 {
                let mut delta = vec![(0., 0.); n];
                for i in 0..n {
                    for j in 0..i {
                        let (dx, dy) = (xy[i].0 - xy[j].0, xy[i].1 - xy[j].1);
                        let d2 = dx * dx + dy * dy + 0.00001;
                        let f = k * k / d2
                            - if edges.contains(&(j, i)) {
                                d2.sqrt() / k
                            } else {
                                0.
                            };
                        delta[i].0 += dx * f;
                        delta[i].1 += dy * f;
                        delta[j].0 -= dx * f;
                        delta[j].1 -= dy * f;
                    }
                }
                for i in 1..n {
                    let (x, y) = xy[i];
                    let (a, b) = (delta[i].0 - x * 1.2, delta[i].1 - y * 1.2);
                    let t = (0.095 * (1. - step as f64 / 110.) / (a * a + b * b + 1e-8).sqrt())
                        .min(0.15);
                    xy[i] = ((x + a * t).clamp(-1., 1.), (y + b * t).clamp(-1., 1.));
                }
            }
        }
        serde_json::json!({"ids":ids,"edges":edges,"xy":xy})
    }
}
