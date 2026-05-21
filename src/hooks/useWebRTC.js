import { useRef, useState, useCallback, useEffect } from 'react';

const ICE_SERVERS = {
  iceServers: [
    {
      urls: "stun:stun.l.google.com:19302",
    },
    {
      urls: "stun:stun1.l.google.com:19302",
    },
    {
      urls: "stun:global.stun.twilio.com:3478",
    },
  ],
};

export function useWebRTC({ roomId, myName, onChat, onReaction, onRaiseHand }) {
  const [peers, setPeers] = useState({}); // peer_id → { name, stream, audio, video, screen, handRaised }
  const [myPeerId, setMyPeerId] = useState(null);
  const [wsState, setWsState] = useState('connecting'); // connecting | open | closed

  const wsRef = useRef(null);
  const pcsRef = useRef({}); // peer_id → RTCPeerConnection
  const localStreamRef = useRef(null);
  const pendingCandidates = useRef({}); // peer_id → [candidates before remote desc]

  // ── helpers ─────────────────────────────────────────────────────────────

  const send = useCallback((msg) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(msg));
    }
  }, []);

  const updatePeer = useCallback((peerId, patch) => {
    setPeers(prev => ({
      ...prev,
      [peerId]: { ...prev[peerId], ...patch },
    }));
  }, []);

  const removePeer = useCallback((peerId) => {
    pcsRef.current[peerId]?.close();
    delete pcsRef.current[peerId];
    setPeers(prev => {
      const next = { ...prev };
      delete next[peerId];
      return next;
    });
  }, []);

  // ── create peer connection ───────────────────────────────────────────────

  const createPC = useCallback((peerId, polite) => {
    if (pcsRef.current[peerId]) return pcsRef.current[peerId];

    const pc = new RTCPeerConnection(ICE_SERVERS);
    pcsRef.current[peerId] = pc;

    // Add local tracks
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach(t => {
        pc.addTrack(t, localStreamRef.current);
    });
  }

    // Remote stream
  // Remote stream (FIXED)
    pc.ontrack = (event) => {
  console.log("🎥 Remote stream received:", event.streams);

  const remoteStream = event.streams[0];

  if (remoteStream) {
    updatePeer(peerId, {
      stream: remoteStream
    });
  }
};

    // ICE
    pc.onicecandidate = e => {
      if (e.candidate) {
        send({ type: 'ice-candidate', target: peerId, candidate: e.candidate });
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') removePeer(peerId);
    };

    // Drain pending candidates
    pc.onsignalingstatechange = async () => {
      if (pc.signalingState === 'stable' && pendingCandidates.current[peerId]) {
        for (const c of pendingCandidates.current[peerId]) {
          try { await pc.addIceCandidate(c); } catch {}
        }
        delete pendingCandidates.current[peerId];
      }
    };



    return pc;
  }, [send, updatePeer, removePeer]);

  // ── signaling message handler ────────────────────────────────────────────

  const handleMessage = useCallback(async (msg) => {
    switch (msg.type) {

      case 'joined': {
  setMyPeerId(msg.peer_id);

  for (const member of msg.members) {
    updatePeer(member.peer_id, { 
      name: member.name, 
      stream: null,
      audio: true,
      video: true
    });
    createPC(member.peer_id, true);
  }
  break;
}


        case 'ice-candidate': {
  const pc = pcsRef.current[msg.from];
  if (!pc) return;

  if (pc.remoteDescription) {
    try {
      await pc.addIceCandidate(msg.candidate);
    } catch (err) {
      console.error("ICE error:", err);
    }
  } else {
    if (!pendingCandidates.current[msg.from]) {
      pendingCandidates.current[msg.from] = [];
    }
    pendingCandidates.current[msg.from].push(msg.candidate);
  }
  break;
}

      case 'peer_joined': {
  updatePeer(msg.peer_id, { 
    name: msg.name, 
    stream: null,
    audio: true,
    video: true  
  });

  const pc = createPC(msg.peer_id, false);

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);

  send({
    type: 'offer',
    target: msg.peer_id,
    sdp: pc.localDescription
  });

  break;
}

      case 'offer': {
        const pc = createPC(msg.from, false);
    await pc.setRemoteDescription(msg.sdp);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        
        send({ type: 'answer', target: msg.from, sdp: pc.localDescription });
        break;
      }

      case 'answer': {
  const pc = pcsRef.current[msg.from];

  if (!pc) return;

  // ✅ prevent duplicate answer crash
  if (pc.signalingState !== "have-local-offer") {
    console.warn("Skipping invalid answer state:", pc.signalingState);
    return;
  }

  await pc.setRemoteDescription(msg.sdp);
  break;
}

      case 'chat': {
        if (msg.from === myPeerId) break;
        onChat?.(msg);
        break;
      }
      case 'reaction': onReaction?.(msg); break;
      case 'raise-hand': onRaiseHand?.(msg); break;

      case 'media-state': {
        updatePeer(msg.from, {
          audio: msg.audio,
          video: msg.video,
          screen: msg.screen,
        });
        break;
      }
      case 'peer_left': {
       removePeer(msg.peer_id);
       break;
      }

      default: 
      break;
    }
  }, [createPC, send, updatePeer, removePeer, onChat, onReaction, onRaiseHand]);

  // ── connect WebSocket ────────────────────────────────────────────────────

  // Keep handleMessage in a ref so `connect` never needs to be recreated
  // when callbacks like onChat/onReaction change. Without this, connect gets
  // a new identity every render → Room's useEffect([connect]) fires again →
  // a new WebSocket + join message is sent each time (the 20-40 connections
  // seen in the server logs).
  const handleMessageRef = useRef(handleMessage);
  useEffect(() => { handleMessageRef.current = handleMessage; }, [handleMessage]);

  const connect = useCallback((stream) => {
    // Prevent double-connecting (React StrictMode mounts twice in dev)
    if (wsRef.current && wsRef.current.readyState < WebSocket.CLOSING) return;

    localStreamRef.current = stream;
    const WS_URL =
  import.meta.env.VITE_WS_URL || "ws://localhost:8765";
    const ws = new WebSocket(WS_URL);
    wsRef.current = ws;

    ws.onopen = () => {
      setWsState('open');
      ws.send(JSON.stringify({ type: 'join', room_id: roomId, name: myName }));
    };

    ws.onmessage = e => {
      try { handleMessageRef.current(JSON.parse(e.data)); } catch {}
    };

    ws.onclose = () => setWsState('closed');
    ws.onerror = () => setWsState('closed');
  // Intentionally omit handleMessage — we use the ref above so this callback
  // is stable for the lifetime of the component.
  }, [roomId, myName]); // eslint-disable-line

  // ── media controls ───────────────────────────────────────────────────────

  const setAudio = useCallback((enabled) => {
    localStreamRef.current?.getAudioTracks().forEach(t => { t.enabled = enabled; });
    send({ type: 'media-state', audio: enabled });
  }, [send]);

const setVideo = useCallback((enabled) => {
  const stream = localStreamRef.current;
  if (!stream) return;

  let videoTrack = stream.getVideoTracks()[0];

  if (videoTrack) {
    videoTrack.enabled = enabled;
  }
  
send({ type: 'media-state', video: enabled });

}, [send]);

const stopScreenShare = useCallback(async () => {
    const camTrack = localStreamRef.current?.getVideoTracks()[0];
    if (!camTrack) return;
    Object.values(pcsRef.current).forEach(pc => {
      const sender = pc.getSenders().find(s => s.track?.kind === 'video');
      if (sender) sender.replaceTrack(camTrack);
    });
    send({ type: 'media-state', screen: false });
  }, [send]);


const startScreenShare = useCallback(async () => {
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: true
    });

    const screenTrack = stream.getVideoTracks()[0];

    Object.values(pcsRef.current).forEach(pc => {
      const sender = pc.getSenders().find(s => s.track?.kind === 'video');
      if (sender) sender.replaceTrack(screenTrack);
    });

    screenTrack.onended = () => {
      stopScreenShare();
    };

    send({ type: 'media-state', screen: true });

    return screenTrack;

  } catch (err) {
    console.error("Screen share error:", err);
    return null;
  }
}, [send, stopScreenShare]);


const sendChat = useCallback((message) => {
  const chatData = {
    type: 'chat',
    room_id: roomId,
    from: myPeerId,
    name: myName,
    message,
    timestamp: new Date().toISOString(),
  };

  onChat?.(chatData);
  send(chatData);

}, [send, myPeerId, myName, roomId]);

  const sendReaction = useCallback((emoji) => {
    send({ type: 'reaction', emoji });
  }, [send]);

  const sendRaiseHand = useCallback((raised) => {
    send({ type: 'raise-hand', raised });
  }, [send]);

  // ── cleanup ──────────────────────────────────────────────────────────────

  useEffect(() => {
    return () => {
      wsRef.current?.close();
      Object.values(pcsRef.current).forEach(pc => pc.close());
    };
  }, []);

  useEffect(() => {
  console.log("🔥 PEERS STATE:", peers);
}, [peers]);

  return {
    peers,
    myPeerId,
    wsState,
    localStreamRef,
    connect,
    setAudio,
    setVideo,
    startScreenShare,
    stopScreenShare,
    sendChat,
    sendReaction,
    sendRaiseHand,
  };
}
