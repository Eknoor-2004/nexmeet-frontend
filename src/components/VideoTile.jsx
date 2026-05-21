import React, { useEffect, useRef } from 'react';
import styles from './VideoTile.module.css';

export default function VideoTile({
  stream,
  name,
  muted = false,
  audioOn = true,
  videoOn = true,
  isLocal = false,
  handRaised = false,
  small = false
}) {
  const videoRef = useRef(null);

  useEffect(() => {
  const video = videoRef.current;
  if (!video) return;

  if (stream) {
    console.log("🎬 Attaching stream to video:", name, stream);

    video.srcObject = stream;

    video.onloadedmetadata = () => {
      video.play().catch(err => console.log("Play error:", err));
    };
  } else {
    console.log("❌ No stream for:", name);
    video.srcObject = null;
  }
}, [stream]);

  const initials = (name || '?')
    .split(' ')
    .map(w => w[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);

  return (
    <div className={`${styles.tile} ${small ? styles.small : ''}`}>
      <div className={styles.videoWrapper}>
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted={isLocal}
          style={{ display: videoOn ? "block" : "none" }}
        />

        {(!videoOn || !stream) && (
          <div className={styles.avatar}>
            <span className={styles.initials}>{initials}</span>
          </div>
        )}
      </div>

      <div className={styles.overlay}>
        <div className={styles.name}>
          {!audioOn && <span className={styles.mutedIcon}>🔇</span>}
          {handRaised && <span className={styles.handIcon}>✋</span>}
          <span>{name}{isLocal ? ' (you)' : ''}</span>
        </div>
      </div>

      {!audioOn && <div className={styles.mutedBadge} />}
    </div>
  );
}