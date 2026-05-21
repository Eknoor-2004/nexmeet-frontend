import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useWebRTC } from '../hooks/useWebRTC';
import VideoTile from '../components/VideoTile';
import Controls from '../components/Controls';
import ChatPanel from '../components/ChatPanel';
import ReactionsOverlay, { useReactions } from '../components/ReactionsOverlay';
import styles from './Room.module.css';
import RecordRTC from 'recordrtc';
import { useAI } from '../hooks/useAI';



export default function Room() {
  const { roomId } = useParams();
  const nav = useNavigate();
  const recorder = useRef(null);
  let myName = sessionStorage.getItem('nexmeet_name');

if (!myName) {
  myName = prompt("Enter your name");

  if (!myName || !myName.trim()) {
    myName = "Guest";
  }

  sessionStorage.setItem('nexmeet_name', myName);
}

  // UI state
  const [chatOpen, setChatOpen] = useState(false);
  const [audioOn, setAudioOn] = useState(true);
  const [videoOn, setVideoOn] = useState(true);
  const [screenSharing, setScreenSharing] = useState(false);
  const [handRaised, setHandRaised] = useState(false);
  const [messages, setMessages] = useState([]);
  const [liveCaptions, setLiveCaptions] = useState([]);
  const mediaRecorderRef = useRef(null);
  const [toast, setToast] = useState(null);
  const [localStream, setLocalStream] = useState(null);
  const [peersState, setPeersState] = useState({}); // hand raised per peer
  const screenTrackRef = useRef(null);
  const { floaters, addReaction } = useReactions();

const socketRef = useRef(null);

useEffect(() => {
  socketRef.current = new WebSocket("ws://localhost:5000");

  socketRef.current.onopen = () => {
    console.log("✅ Connected to AI server");
  };

  socketRef.current.onmessage = (event) => {
    const data = JSON.parse(event.data);

    if (data.type === "transcription" && data.text && data.text !== "null") {
  setLiveCaptions(prev => [...prev.slice(-4), data.text]);
}
  };

  return () => socketRef.current.close();
}, []);



  const showToast = useCallback((text) => {
    setToast(text);
    setTimeout(() => setToast(null), 3000);
  }, []);

  const onChat = useCallback((msg) => {
    setMessages(prev => [...prev, msg]);
  }, []);

  const onReaction = useCallback((msg) => {
    addReaction(msg.emoji, msg.name);
  }, [addReaction]);

  const onRaiseHand = useCallback((msg) => {
    showToast(`${msg.name} ${msg.raised ? 'raised their hand ✋' : 'lowered their hand'}`);
    setPeersState(prev => ({ ...prev, [msg.from]: { ...prev[msg.from], handRaised: msg.raised } }));
  }, [showToast]);

  const {
    peers, myPeerId, wsState,
    localStreamRef, connect,
    setAudio, setVideo,
    startScreenShare, stopScreenShare,
    sendChat, sendReaction, sendRaiseHand,
  } = useWebRTC({ roomId, myName, onChat, onReaction, onRaiseHand });
  const { messages: aiMessages, sendToAI } = useAI();
  // Start camera then connect
  useEffect(() => {
  let mounted = true;
  let currentStream;

  // Start camera then connect
  const startMedia = async () => {
    try {
      currentStream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: true
      });

    setVideoOn(true); // 🔥 ensure UI shows video

      console.log("STREAM:", currentStream);
      console.log("VIDEO TRACKS:", currentStream.getVideoTracks());

      if (!mounted) {
        currentStream.getTracks().forEach(t => t.stop());
        return;
      }

      setLocalStream(currentStream);
      connect(currentStream);

    } catch (err) {
      console.warn('Media error:', err);
      connect(null);
    }
  };

  startMedia();

  return () => {
    mounted = false;
    if (currentStream) {
      currentStream.getTracks().forEach(track => track.stop());
    }
  };

}, [connect]);

  // New peer toast
  useEffect(() => {
    const names = Object.values(peers).map(p => p.name);
    if (names.length > 0) {
      // only show for latest join (peers object grows)
    }
  }, [peers]);

  // ── handlers ─────────────────────────────────────────────────────────────

  const toggleAudio = () => {
    const next = !audioOn;
    setAudioOn(next);
    setAudio(next);
  };

  const toggleVideo = () => {
  const next = !videoOn;
  setVideoOn(next);
  setVideo(next); 
};

  const toggleScreen = async () => {
    if (screenSharing) {
      screenTrackRef.current?.stop();
      screenTrackRef.current = null;
      await stopScreenShare();
      setScreenSharing(false);
    } else {
      const track = await startScreenShare();
      if (track) {
        screenTrackRef.current = track;
        setScreenSharing(true);
        track.onended = () => { setScreenSharing(false); screenTrackRef.current = null; };
      }
    }
  };

  const toggleHand = () => {
    const next = !handRaised;
    setHandRaised(next);
    sendRaiseHand(next);
  };

  const handleReaction = (emoji) => {
    addReaction(emoji, 'You');
    sendReaction(emoji);
  };

  const leave = () => {
    localStream?.getTracks().forEach(t => t.stop());
    nav('/');
  };

  // Add START recording function 
  const startRecording = () => {
  const stream = localStream;

  if (!stream) {
    console.log("No stream found");
    return;
  }

  const audioTracks = stream.getAudioTracks();
  if (!audioTracks.length) {
    console.log("No audio track");
    return;
  }

  const audioStream = new MediaStream(audioTracks);

  recorder.current = new RecordRTC(audioStream, {
    type: 'audio',
    mimeType: 'audio/webm'
  });

  recorder.current.startRecording();
  console.log("Recording started...");
};

// Add STOP recording function

const stopRecording = async () => {
  return new Promise(resolve => {
    recorder.current.stopRecording(() => {
      const blob = recorder.current.getBlob();
      console.log("Recording stopped");
      resolve(blob);
    });
  });
};

// Send audio to backend
// Send full audio (manual recording)
const sendAudioToServer = async (blob) => {
  const formData = new FormData();
  formData.append("audio", blob, "recording.webm");

  try {
    const res = await fetch("http://localhost:5000/transcribe", {
      method: "POST",
      body: formData,
    });

    const data = await res.json();

    if (data.text) {
      setMessages(prev => [
        ...prev,
        { from: "You (Voice)", text: data.text }
      ]);

      sendToAI(data.text);
    }

  } catch (err) {
    console.error("Error sending audio:", err);
  }
};


// ✅ THIS MUST BE OUTSIDE
const sendAudioChunk = async (blob) => {
  const formData = new FormData();
  formData.append("audio", blob, "chunk.webm");

  try {
    const res = await fetch("http://localhost:5000/transcribe", {
      method: "POST",
      body: formData,
    });

    const data = await res.json();

    if (data.text && data.text.trim() !== "") {
  setLiveCaptions(prev => [...prev.slice(-4), data.text]);
  sendToAI(data.text);
}

  } catch (err) {
    console.error("Chunk error:", err);
  }
};


// ✅ ALSO OUTSIDE
const startLiveCaptions = async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: true
    });

    const mediaRecorder = new MediaRecorder(stream, {
      mimeType: "audio/webm"
    });

    mediaRecorderRef.current = mediaRecorder;

    mediaRecorder.ondataavailable = async (event) => {
      if (event.data.size > 0 && socketRef.current?.readyState === 1) {
        const arrayBuffer = await event.data.arrayBuffer();
        socketRef.current.send(arrayBuffer);
      }
    };

    mediaRecorder.start(8000); // every 8 sec

    setTimeout(() => {
      mediaRecorderRef.current?.stop();
      console.log("Auto stopped after 2 mins");
    }, 120000);

    console.log("🎤 Live captions started");

  } catch (err) {
    console.error("Live captions error:", err);
  }
};

const stopLiveCaptions = () => {
  if (mediaRecorderRef.current) {
    mediaRecorderRef.current.stream
      ?.getTracks()
      .forEach(track => track.stop());
    
    mediaRecorderRef.current.stop();
    mediaRecorderRef.current = null;
  }

  console.log("🛑 Live captions stopped");
};

  // ── layout math ──────────────────────────────────────────────────────────

  const peerList = Object.entries(peers || {});
  const totalVideos = 1 + peerList.length; // me + others
  console.log("PEERS STATE:", peers);
  const gridCols = totalVideos === 1 ? 1 : totalVideos <= 4 ? 2 : totalVideos <= 9 ? 3 : 4;
  useEffect(() => {
  console.log("🔥 UPDATED PEERS:", peers);
}, [peers]);

  return (
    <div className={styles.layout}>
      {/* Main area */}
      <div className={styles.main}>
        {/* Header */}
        <div className={styles.topBar}>
          <div className={styles.logo}>⬡ NexMeet</div>
          <div className={styles.roomInfo}>
            <span className={`${styles.dot} ${wsState === 'open' ? styles.dotGreen : styles.dotAmber}`} />
            <span className={styles.roomCode}>{roomId}</span>
          </div>
          <div className={styles.peerCount}>
            {1 + peerList.length} participant{peerList.length !== 0 ? 's' : ''}
          </div>
        </div>

        {/* Video grid */}
        <div className={styles.videoArea} style={{ position: 'relative' }}>

  {/* Video grid */}
  <div
    className={styles.grid}
    style={{ gridTemplateColumns: `repeat(${gridCols}, 1fr)` }}
  >
    {/* Local */}
    <VideoTile
  stream={localStream}
  name={myName} 
  isLocal={true}
  videoOn={videoOn}
  audioOn={audioOn}
/>  

    {/* Remote peers */}
{peerList.map(([pid, peer]) => {
  console.log("Rendering Peer:", pid, peer.stream); // ✅ debug

  return (
    <VideoTile
      key={pid + (peer.stream ? '_stream' : '_no_stream')}
      stream={peer.stream}
      name={peer.name || 'Remote User'}
      audioOn={peer.audio !== false}
      videoOn={peer.video !== false}  
      handRaised={peersState[pid]?.handRaised}
    />
  );
})}

  </div>

  {/* Floating reactions */}
  <ReactionsOverlay floaters={floaters} />

  {/* Waiting message */}
  {peerList.length === 0 && (
    <div className={styles.waiting}>
      <div className={styles.waitingCard}>
        <div className={styles.waitingSpinner} />
        <p>Waiting for others to join...</p>
      </div>
    </div>
  )}

  {/* 📝 LIVE CAPTIONS */}
<div style={{
  position: "absolute",
  bottom: 160,
  left: "50%",
  transform: "translateX(-50%)",
  background: "rgba(0,0,0,0.75)",
  padding: "12px 18px",
  borderRadius: 12,
  maxWidth: "60%",
  textAlign: "center",
  backdropFilter: "blur(6px)"
}}>
  {liveCaptions.slice(-2).map((text, i) => (
    <div key={i} style={{ color: "white", fontSize: "16px" }}>
      {text}
    </div>
  ))}
</div>

  {/* 🤖 AI Assistant */}
  <div style={{
    position: "absolute",
    bottom: 100,
    right: 20,
    background: "#111",
    padding: 10
  }}>
<button onClick={() => sendToAI("summarize")}>
      Ask AI 🤖
    </button>

    {aiMessages.map((m, i) => (
      <div key={i} style={{ color: "white" }}>
        <b>{m.from}:</b> {m.text}
      </div>
    ))}
  </div>

</div>
       
        {/* Controls */}
        <Controls
          audioOn={audioOn}
          videoOn={videoOn}
          screenSharing={screenSharing}
          handRaised={handRaised}
          onToggleAudio={toggleAudio}
          onToggleVideo={toggleVideo}
          onToggleScreen={toggleScreen}
          onToggleHand={toggleHand}
          onReaction={handleReaction}
          onLeave={leave}
          onToggleChat={() => setChatOpen(v => !v)}
          chatOpen={chatOpen}
          roomId={roomId}
          startRecording={startRecording}
          stopAndAnalyze={async () => {
    const blob = await stopRecording();
    await sendAudioToServer(blob);
  }}
          startCaptions={startLiveCaptions}
          stopCaptions={stopLiveCaptions}
        />
      </div>

      {/* Chat sidebar */}
      {chatOpen && (
        <div className={styles.sidebar}>
          <ChatPanel
            messages={messages}
            onSend={sendChat}
            myPeerId={myPeerId}
          />
        </div>
      )}

      {/* Toast notification */}
      {toast && (
        <div className={styles.toast}>{toast}</div>
      )}
    </div>
  );
}
