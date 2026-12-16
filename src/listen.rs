//! Local acoustic comparison, independent of titles, credits and note links.
//! Scores describe the supplied excerpt. They are neither identity probabilities
//! nor evidence of shared authorship, musical influence or use of a sample.
use serde_json::{json, Value};
use std::f32::consts::TAU;

// Octave-spaced centers at 43, 86, 172, ... 11008 Hz. Outer bands include tails.
const BANDS: usize = 9;
const FEATURES: usize = BANDS + 3;

/// Radix-2, in-place FFT. The input is already in bit-reversed order.
fn fft(data: &mut [(f32, f32)], rotation: &[(f32, f32)]) {
    let n = data.len();
    let mut size = 2;
    while size <= n {
        let step = n / size;
        for group in data.chunks_exact_mut(size) {
            let (left, right) = group.split_at_mut(size / 2);
            for (i, (a, b)) in left.iter_mut().zip(right).enumerate() {
                let (c, s) = rotation[i * step];
                let (x, y) = (c * b.0 - s * b.1, s * b.0 + c * b.1);
                *b = (a.0 - x, a.1 - y);
                *a = (a.0 + x, a.1 + y);
            }
        }
        size *= 2;
    }
}

fn unusable(label: &str) -> Value {
    json!({"features": [], "summary": label})
}

fn balance(f: &[f32]) -> &'static str {
    let share = |slice: &[f32]| slice.iter().map(|x| x * x).sum::<f32>();
    if share(&f[..3]) > 0.5 {
        "Low end"
    } else if share(&f[3..6]) > 0.5 {
        "Midrange"
    } else if share(&f[6..BANDS]) > 0.5 {
        "High end"
    } else {
        "Mixed spectrum"
    }
}

fn variation(value: f32) -> &'static str {
    if value < 0.09 {
        "steady level"
    } else if value < 0.37 {
        "moderate level changes"
    } else {
        "wide level changes"
    }
}

/// Analyze up to 30 seconds of mono PCM. Empty features mean no usable excerpt.
/// The descriptor consists of root-normalized spectral energies, spectral peak
/// concentration and two measures of envelope variation, all independent of gain.
pub fn describe(samples: &[f32], sample_rate: u32) -> Value {
    if !(1000..=384_000).contains(&sample_rate) {
        return unusable("Unsupported sample rate");
    }
    let rate = sample_rate as usize;
    let samples = &samples[..samples.len().min(rate * 30)];
    // Roughly 32–64 ms per frame. Half-overlap avoids missing short attacks.
    let n = (rate / 32).next_power_of_two().clamp(128, 16384);
    if samples.len() < n * 3 {
        return unusable("Excerpt too short");
    }

    let rotation: Vec<_> = (0..n / 2)
        .map(|j| {
            let (s, c) = (-TAU * j as f32 / n as f32).sin_cos();
            (c, s)
        })
        .collect();
    let window: Vec<_> = (0..n)
        .map(|j| {
            let reversed = j.reverse_bits() >> (usize::BITS - n.trailing_zeros());
            (reversed, 0.5 - 0.5 * (TAU * j as f32 / n as f32).cos())
        })
        .collect();
    let bands: Vec<_> = (1..=n / 2)
        .map(|k| {
            let hz = k as f32 * sample_rate as f32 / n as f32;
            let pos = (hz / 43.0).log2().clamp(0.0, (BANDS - 1) as f32);
            let low = (pos as usize).min(BANDS - 2);
            (low, pos - low as f32)
        })
        .collect();

    let mut data = vec![(0., 0.); n];
    let mut power = [0.0; BANDS];
    let mut peak_power = 0.0;
    let mut envelope = Vec::new();
    for frame in samples.windows(n).step_by(n / 2) {
        if frame.iter().any(|v| !v.is_finite() || v.abs() > 1024.0) {
            return unusable("Invalid audio samples");
        }
        let mean = frame.iter().sum::<f32>() / n as f32;
        for (&sample, &(index, scale)) in frame.iter().zip(&window) {
            data[index] = ((sample - mean) * scale, 0.);
        }
        fft(&mut data, &rotation);
        let mut energy = 0.0;
        let mut peak = 0.0_f32;
        for (&(re, im), &(k, frac)) in data[1..].iter().zip(&bands) {
            let p = re * re + im * im;
            power[k] += p * (1.0 - frac);
            power[k + 1] += p * frac;
            energy += p;
            peak = peak.max(p);
        }
        peak_power += peak;
        envelope.push(energy.sqrt() / n as f32);
    }

    let max_level = envelope.iter().copied().fold(0.0, f32::max);
    if max_level < 1e-5 {
        return unusable("Too quiet to compare");
    }
    // Trim near-silence at the ends only. Internal rests are part of the rhythm.
    let active = |v: &f32| *v > max_level * 0.01;
    let first = envelope.iter().position(active).unwrap_or(0);
    let last = envelope.iter().rposition(active).unwrap_or(first);
    let levels = &envelope[first..=last];
    let rms = (levels.iter().map(|x| x * x).sum::<f32>() / levels.len() as f32).sqrt();
    let mean = levels.iter().sum::<f32>() / levels.len() as f32;
    let spread = (1.0 - (mean / rms).powi(2)).max(0.0).sqrt();
    let change =
        levels.windows(2).map(|p| (p[1] - p[0]).abs()).sum::<f32>() / (levels.len() as f32 * rms);
    let total: f32 = power.iter().sum();
    let mut f = [0.0; FEATURES];
    for (dst, p) in f.iter_mut().zip(power) {
        *dst = (p / total).sqrt();
    }
    f[BANDS] = (peak_power / total).sqrt().min(1.);
    f[BANDS + 1] = spread.min(1.);
    f[BANDS + 2] = change.min(1.);
    let summary = format!("{} · {}", balance(&f), variation(spread));
    json!({"features": f, "summary": summary})
}

/// Rank by overlap of spectral energy, discounted for different textures and
/// changes in level. The result is a heuristic similarity on a zero-to-one scale.
pub fn compare(a: &[f32], b: &[f32]) -> Value {
    let valid = |f: &[f32]| {
        f.len() == FEATURES
            && f.iter().all(|x| (0.0..=1.0).contains(x))
            && (f[..BANDS].iter().map(|x| x * x).sum::<f32>() - 1.0).abs() < 0.01
    };
    if !valid(a) || !valid(b) {
        return json!({"score": 0.0, "reason": "No comparable audio"});
    }
    let overlap = a[..BANDS].iter().zip(b).map(|(x, y)| x * y).sum::<f32>();
    let diff = |i: usize| (a[BANDS + i] - b[BANDS + i]).abs();
    let score = (overlap * (1.0 - 0.38 * diff(0) - 0.32 * diff(1) - 0.30 * diff(2))).clamp(0., 1.);
    let reason = if overlap < 0.55 {
        "Limited frequency overlap".to_owned()
    } else if diff(1) > 0.24 || diff(2) > 0.2 {
        "Shared frequencies, different level changes".to_owned()
    } else if diff(0) > 0.24 {
        "Shared frequencies, different tonal peaks".to_owned()
    } else if balance(a) == balance(b) && variation(a[BANDS + 1]) == variation(b[BANDS + 1]) {
        format!("{} · {}", balance(a), variation(a[BANDS + 1]))
    } else if overlap > 0.87 {
        "Similar frequency balance and level changes".to_owned()
    } else {
        "Some frequency overlap and similar level changes".to_owned()
    };
    json!({"score": score, "reason": reason})
}

#[cfg(test)]
mod tests {
    use super::*;

    fn features(hz: f32, rate: u32, gain: f32) -> Vec<f32> {
        let samples: Vec<_> = (0..rate)
            .map(|i| gain * (TAU * hz * i as f32 / rate as f32).sin())
            .collect();
        serde_json::from_value(describe(&samples, rate)["features"].clone()).unwrap()
    }

    #[test]
    fn silence_and_invalid_input_do_not_match() {
        for samples in [
            vec![],
            vec![0.0; 8000],
            vec![0.5; 8000],
            vec![f32::NAN; 8000],
        ] {
            assert_eq!(describe(&samples, 8000)["features"], json!([]));
        }
        assert_eq!(compare(&[], &[])["score"], 0.0);
        assert_eq!(compare(&[1.0; FEATURES], &[1.0; FEATURES])["score"], 0.0);
    }

    #[test]
    fn tones_tolerate_gain_and_sample_rate_differences() {
        let a = features(440., 22_050, 0.9);
        let b = features(440., 48_000, 0.04);
        let c = features(3300., 44_100, 0.9);
        assert!(compare(&a, &b)["score"].as_f64().unwrap() > 0.92);
        assert!(compare(&a, &c)["score"].as_f64().unwrap() < 0.1);
        assert_eq!(compare(&a, &b), compare(&b, &a));
    }

    #[test]
    fn broadband_noise_has_different_texture_from_a_tone() {
        let mut state = 123_u32;
        let noise: Vec<_> = (0..22050)
            .map(|_| {
                state = state.wrapping_mul(1664525).wrapping_add(1013904223);
                state as f32 / u32::MAX as f32 - 0.5
            })
            .collect();
        let a: Vec<f32> =
            serde_json::from_value(describe(&noise, 22050)["features"].clone()).unwrap();
        let b = features(440., 22050, 0.4);
        assert!(compare(&a, &a)["score"].as_f64().unwrap() > 0.99);
        assert!(compare(&a, &b)["score"].as_f64().unwrap() < 0.45);
    }

    #[test]
    #[ignore = "requires ffmpeg and the demo MP3s"]
    fn rank_demo_pair() {
        let clip = |title: &str| -> Vec<f32> {
            let pcm = std::process::Command::new("ffmpeg")
                .args([
                    "-v",
                    "error",
                    "-i",
                    &format!("demo/Music/{title}.mp3"),
                    "-ac",
                    "1",
                    "-ar",
                    "22050",
                    "-f",
                    "f32le",
                    "-",
                ])
                .output()
                .unwrap();
            assert!(pcm.status.success());
            let samples: Vec<_> = pcm
                .stdout
                .chunks_exact(4)
                .map(|x| f32::from_le_bytes(x.try_into().unwrap()))
                .collect();
            let result = describe(&samples, 22050);
            println!("{title} {result}");
            serde_json::from_value(result["features"].clone()).unwrap()
        };
        let a = clip("Before the Beacon");
        let b = clip("Glass Tide");
        println!("demo pair {}", compare(&a, &b));
        println!("tone vs demo {}", compare(&a, &features(440., 22050, 0.9)));
        assert!(compare(&a, &b)["score"].as_f64().unwrap() > 0.6);
    }
}
